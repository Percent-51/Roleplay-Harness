import { createOfficialSessionPort } from './session-port.mjs';
import { runtimeError } from '../adapter.mjs';
import { createRenderBridge } from './render-bridge.mjs';
import { collectUnifiedPlayAssets } from './build.mjs';
import { collectNativeStoryAssets } from './build-native-story.mjs';
import { createRenderBridge as createNativeStoryRenderBridge } from './native-story-render-bridge.mjs';
import { createScriptSignalRelay } from './signal-relay.mjs';
import { createNativeBoundAudioControl, installBoundAudioCloseIPC } from './native-bound-audio-control.mjs';

export const inject = ['webServer', 'connection', 'sessionController', 'workspaceController', 'sessions', 'agents', 'tavernSessionSignals'];
export async function apply(ctx, config) {
  if (!config?.sourceRoot) throw new TypeError('Unified native plugin requires fixed sourceRoot');
  const nativeStory = config.nativeStory === true;
  const { assets, styles, stylesheetOwners = {} } = await (nativeStory ? collectNativeStoryAssets : collectUnifiedPlayAssets)({ sourceRoot: config.sourceRoot,
    dependencyAnchor: config.dependencyAnchor ?? process.env.DSH_TAVERN_HOST_DEPENDENCY_ANCHOR });
  const boundAudio = config.boundAudioImport === undefined ? null : createNativeBoundAudioControl({
    config: config.boundAudioImport, getAssetLibrary: () => ctx.get('assetLibrary'),
    report: error => ctx.logger?.error?.(error),
  });
  if (boundAudio) ctx.effect(() => {
    const off=installBoundAudioCloseIPC(boundAudio);
    return async () => { await boundAudio.quiesce(); off(); };
  });
  const render = (nativeStory ? createNativeStoryRenderBridge : createRenderBridge)({ timeoutMs: config.timeoutMs });
  const signals = createScriptSignalRelay({ source: ctx.get('tavernSessionSignals'), identify: input => render.identity(input) });
  ctx.effect(() => () => signals.dispose());
  const port = createOfficialSessionPort(Object.fromEntries([
    ...['sessionController', 'workspaceController', 'sessions', 'agents'].map(key => [key, ctx.get(key)]),
    ['workspaceRoot', config?.workspaceRoot],
  ]));
  const methods = new Set(['create', 'read', 'activate', 'submit', 'continue', 'cancel', 'flush', 'importBoundAudio', 'readBoundAudioImportStatus']);
  const renderMethods = new Set(['issue', 'rebind', 'recover', 'update', 'reconcile', 'attach', 'domPeers', 'ready', 'executionState', 'signalPoll', 'fail', 'poll', 'acknowledge', 'beforeSubmit', 'prepareClose', 'detach', 'resume', 'status', 'draft', 'clearDraft', 'readNative', 'submitNative',
    'queueOpening', 'openingSelection', 'selectOpening', 'openingState', 'clearOpening', 'abandonOpening', 'freezeOpening', 'resumeOpening',
    'cardStagePreference', 'setCardStagePreference', 'prepareUnpublishedClose']);
  if (nativeStory) for (const method of ['storyPeers', 'registerBootstrapPeer', 'startDocumentRuntime',
    'abortInitialization', 'retryInitialization', 'initializationFailures', 'executionExit']) renderMethods.add(method);
  ctx.effect(() => ctx.get('webServer').register({
    kind: 'exact', path: '/api/roleplay-harness-play',
    async handler(request, response) {
      const send = (status, value) => {
        response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify(value));
      };
      const rejection = ctx.get('connection').requestRejection(request);
      if (rejection !== undefined) return send(rejection, { ok: false, error: { code: 'DSHT_AUTH', message: '请使用本实例原生认证连接' } });
      try {
        if (request.method !== 'POST') throw runtimeError('DSHT_METHOD', 'POST required');
        const chunks = []; let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 8 * 1024 * 1024) throw runtimeError('DSHT_BODY_LIMIT', '统一作品控制请求超过8MiB');
          chunks.push(chunk);
        }
        const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const renderMethod = typeof input.method === 'string' && input.method.startsWith('render:') ? input.method.slice(7) : null;
        if (!renderMethod && size > 65536) throw runtimeError('DSHT_BODY_LIMIT', '玩家行动请求超过64KiB');
        if (!methods.has(input.method) && !renderMethods.has(renderMethod)) throw runtimeError('DSHT_METHOD', '未知统一执行操作');
        const args = input.input ?? {};
        let value;
        if (input.method === 'readBoundAudioImportStatus') {
          if (Object.keys(input).some(key => !['method','input'].includes(key))) throw runtimeError('DESKTOP_BOUND_AUDIO_EXPLICIT_ACTION', '音频核读不能附带scope');
          if (!boundAudio) throw runtimeError('DESKTOP_BOUND_AUDIO_CONFIG_MISSING', '本实例未配置固定绑定音频导入');
          value = await boundAudio.readStatus(args);
        } else if (input.method === 'importBoundAudio') {
          if (Object.keys(input).some(key => !['method','input'].includes(key))) throw runtimeError('DESKTOP_BOUND_AUDIO_EXPLICIT_ACTION', '音频导入不能附带scope');
          if (!boundAudio) throw runtimeError('DESKTOP_BOUND_AUDIO_CONFIG_MISSING', '本实例未配置固定绑定音频导入');
          try { value = await boundAudio.import(args); }
          catch (error) { ctx.logger?.error?.(error); return send(400, { ok: false, error: {
            code: error.code || 'DSHT_BOUND_AUDIO_IMPORT', message: '固定绑定音频导入未完成，请保留原导入账并检查本实例素材库', retryable: false } }); }
        } else if (['readNative', 'submitNative'].includes(renderMethod)) {
          const identity = renderMethod === 'submitNative' ? render.authorizeSubmission(args) : render.identity(args);
          value = renderMethod === 'readNative' ? await port.read(identity) : await port.submit({ ...identity,
            requestId: args.requestId, text: args.text });
        } else if (renderMethod === 'recover') {
          await port.read({ sessionId: args.sessionId });
          value = render.recover(args);
        } else if (renderMethod === 'signalPoll') value = signals.read(args);
        else if (nativeStory && renderMethod === 'prepareClose') {
          const rebound = render.rebind(args);
          if (rebound.status === 'closed') value = { prepared: true };
          else {
            const snapshot = await port.read({ sessionId: args.sessionId });
            value = await render.prepareClose(args, { nativeState: snapshot.state });
          }
        }
        else if (nativeStory && renderMethod === 'rebind') {
          const rebound = render.rebind(args);
          if (rebound.status === 'closed') value = rebound;
          else {
            const snapshot = await port.read({ sessionId: args.sessionId });
            value = render.rebind(args, { nativeState: snapshot.state });
          }
        } else if (nativeStory && ['abortInitialization', 'retryInitialization'].includes(renderMethod)) {
          const identity = renderMethod === 'abortInitialization' ? render.initializationTarget(args)
            : (render.rebind(args), { workId: args.workId, sessionId: args.sessionId });
          const snapshot = await port.read(identity);
          value = render[renderMethod](args, { nativeState: snapshot.state });
        } else if (nativeStory && renderMethod === 'startDocumentRuntime') {
          const controller = new AbortController();
          const disconnected = () => { if (!response.writableEnded) controller.abort(runtimeError('DSHT_DOCUMENT_LEFT', '原初始化请求已断开，未开始原运行')); };
          response.once('close', disconnected);
          try { value = await render.startDocumentRuntime(args, { signal: controller.signal }); }
          finally { response.removeListener('close', disconnected); }
        }
        else value = renderMethod ? await render[renderMethod](args) : await port[input.method](args);
        if (renderMethod === 'detach' && value.status === 'closed') await signals.release(args.ticket);
        send(200, { ok: true, value });
      } catch (error) {
        // Full filesystem/receipt Error remains native; never publish paths to a browser.
        if ((boundAudio && error.code?.startsWith('DESKTOP_BOUND_AUDIO')) || error.code === 'DSHT_BOUND_AUDIO_PACK_SUPPLY') {
          ctx.logger?.error?.(error);
          return send(400, { ok: false, error: { code: error.code, message: '固定绑定音频导入未完成，请保留原导入账并检查本实例素材库', retryable: false } });
        }
        send(400, { ok: false, error: { code: error.code || 'DSHT_NATIVE_PLAY',
          message: error.message, retryable: error.retryable === true } });
      }
    },
  }));
  ctx.effect(() => ctx.get('webServer').register({
    kind: 'prefix', path: '/api/roleplay-harness-play/render',
    async handler(request, response) {
      const url = new URL(request.url, 'http://dsh.invalid');
      const asset = /^\/api\/roleplay-harness-play\/render\/assets\/(.+)$/.exec(url.pathname);
      const match = !asset && /^\/api\/roleplay-harness-play\/render\/([^/]+)\/([^/]+)\/(?:([^/]+)\/)?$/.exec(url.pathname);
      // Only this fixed work document may use the official root-token exchange.
      // Cookie minting, origin checks and denial remain the native authority.
      const authRequest = match ? { method: request.method, headers: request.headers, url: `/${url.search}` } : request;
      if (!ctx.get('connection').authorizeIndex(authRequest, response)) return;
      if (request.method !== 'GET') { response.writeHead(405); response.end(); return; }
      const common = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
      if (asset && assets.has(asset[1])) {
        const type = asset[1].endsWith('.css') ? 'text/css; charset=utf-8' : asset[1].endsWith('.woff2') ? 'font/woff2'
          : /\.(?:m?js)$/.test(asset[1]) ? 'text/javascript; charset=utf-8' : 'text/plain; charset=utf-8';
        response.writeHead(200, { ...common, 'Content-Type': type });
        response.end(assets.get(asset[1])); return;
      }
      if (!match) { response.writeHead(404, common); response.end(); return; }
      const identity = JSON.stringify({ ticket: match[1], surfaceId: decodeURIComponent(match[2]),
        ...(match[3] ? { surfaceVersion: decodeURIComponent(match[3]) } : {}) }).replace(/</g, '\\u003c');
      const surfaceId = decodeURIComponent(match[2]);
      let kind;
      if (nativeStory) {
        try { kind = render.surfaceKind({ ticket: match[1], surfaceId, ...(match[3] ? { surfaceVersion: decodeURIComponent(match[3]) } : {}) }); }
        catch (error) { response.writeHead(400, { ...common, 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ ok: false, error: { code: error.code || 'DSHT_STORY', message: error.message } })); return; }
      }
      response.writeHead(200, { ...common, 'Content-Type': 'text/html; charset=utf-8' });
      const entry = surfaceId === '@native-execution' ? nativeStory ? 'execution-story-entry.mjs' : 'execution-entry.mjs'
        : kind === 'story' ? 'story-surface-entry.mjs'
        : surfaceId.startsWith('@native-card-stage:') ? 'card-stage-entry.mjs' : 'surface-entry.mjs';
      const links = styles.map(name => `<link rel="stylesheet"${stylesheetOwners[name] ? ` data-plugin-css="${stylesheetOwners[name]}"` : ''} href="/api/roleplay-harness-play/render/assets/${name}">`).join('');
      const stageSizing = surfaceId.startsWith('@native-card-stage:') ? 'html,body,#work{height:100%}' : '';
      response.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${links}${boundAudio ? '<meta name="dsh-bound-audio-import" content="enabled">' : ''}<style>html,body{margin:0;color:inherit;background:transparent}#work{width:100%}${stageSizing}[role=alert]{font:14px system-ui;color:#a12b2b;white-space:pre-wrap}</style><main id="work"></main><script id="identity" type="application/json">${identity}</script><script type="module" src="/api/roleplay-harness-play/render/assets/${entry}"></script></html>`);
    },
  }));
}
