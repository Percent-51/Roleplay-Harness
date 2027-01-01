import dns from 'node:dns/promises';
import https from 'node:https';
import { promisify } from 'node:util';
import { gunzip, inflate, brotliDecompress } from 'node:zlib';
import { assertSafeUrl, isPublicAddress, waitForSignal } from '../web-research-plugin/ssrf.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';

const limit = 8 * 1024 * 1024;
const extraTypes = new Map([
  ['binary', /^(?:image\/(?:png|jpeg|gif|webp|avif)|audio\/(?:mpeg|wav|ogg|mp4|webm|aac)|video\/(?:mp4|webm|ogg)|font\/(?:woff2?|ttf|otf))$/],
  ['module', /^(application|text)\/(java|ecma)script$/], ['html', /^text\/html$/],
  ['fetch', /^(?:application\/(?:json|javascript)|text\/(?:plain|javascript|html))$/],
]);
const types = new Map([
  ['remote-document', /^text\/html$/],
  ['css', /^text\/css$/], ['script', /^(application|text)\/(java|ecma)script$/],
  ['image', /^image\/(png|jpeg|gif|webp|avif)$/],
]);
const fail = (code, message) => hostError('ST_PANEL_RESOURCE_' + code, message);
const resourceStage = Symbol('resourceStage');
const originError = (stage = 'url') => Object.assign(fail('ORIGIN', '只允许公开 HTTPS 静态资源'), { [resourceStage]: stage });
const scopeError = () => hostError('ST_AUTHOR_PANEL_SCOPE', '请重新打开已授权的原卡面板');
const denied = () => hostError('CUSTOM_UI_CAPABILITY_DENIED', '本卡面板授权缺失或已变更');

const decoders = new Map([['gzip', promisify(gunzip)], ['br', promisify(brotliDecompress)], ['deflate', promisify(inflate)]]);
const aliases = new Map([['application/x-javascript', 'application/javascript'], ['application/font-woff', 'font/woff'],
  ['application/x-font-woff', 'font/woff'], ['application/font-woff2', 'font/woff2']]);

export async function downloadPanelAsset({ url, kind }, signal, check, redirects = 0) {
  return requestAsset(url, kind, signal, check, redirects, url);
}

async function requestAsset(url, kind, signal, check, redirects, original) {
  let resolving = false;
  const { addresses } = await assertSafeUrl(url, { signal, lookupImpl(host, options) {
    resolving = true;
    return dns.lookup(host, options);
  } }).catch(error => {
    if (signal.aborted) throw error;
    if (error.code === 'WEB_SSRF') {
      error[resourceStage] = resolving ? 'dns-policy' : 'url';
      throw error;
    }
    throw Object.assign(fail('FETCH', '面板素材未能读取'), { [resourceStage]: 'dns-lookup' });
  });
  // 资料搜索允许本地代理的合成 IP，作者素材不共享该例外。
  if (addresses.some(row => !isPublicAddress(row.address))) throw originError('dns-synthetic-range');
  await check();
  signal.throwIfAborted();
  const response = await new Promise((resolve, reject) => {
    https.get(url, { agent: false, signal, lookup(_host, options, done) {
      if (options.all) done(null, addresses);
      else done(null, addresses[0].address, addresses[0].family);
    } }, resolve).once('error', reject);
  });
  try {
    const status = response.statusCode;
    const location = response.headers.location;
    if (redirects > 0 && [301, 302, 303, 307, 308].includes(status) && location && URL.canParse(location, url)) {
      const next = new URL(location, url);
      if (next.origin !== new URL(original).origin || next.protocol !== 'https:' || next.username || next.password ||
          next.href.length > 2048 || /[?#]/.test(next.href)) throw originError('redirect');
      response.destroy();
      await check();
      return requestAsset(next.href, kind, signal, check, redirects - 1, original);
    }
    if (!(status >= 200 && status < 300)) throw Object.assign(fail('HTTP', '素材请求未成功或跳转受限'), { upstreamStatus: status });
    const mime = (response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    const contentType = aliases.get(mime) ?? mime;
    const textPage = kind === 'remote-document' && contentType === 'text/plain' && /[.]txt$/i.test(new URL(url).pathname);
    if (!textPage && !(types.get(kind) ?? extraTypes.get(kind))?.test(contentType)) throw fail('TYPE', '素材类型与声明不符');
    const tooLarge = () => fail('LIMIT', '素材为空或超过 8 MiB');
    if (Number(response.headers['content-length']) > limit) throw tooLarge();
    let size = 0;
    const chunks = [];
    for await (const chunk of response) {
      size += chunk.length;
      if (size > limit) throw tooLarge();
      chunks.push(chunk);
    }
    if (!size) throw tooLarge();
    let body = Buffer.concat(chunks);
    const encoding = response.headers['content-encoding']?.trim().toLowerCase();
    if (encoding && encoding !== 'identity') {
      const decode = decoders.get(encoding);
      if (!decode) throw fail('TYPE', '不支持此素材压缩格式');
      try { body = await decode(body, { maxOutputLength: limit }); }
      catch (error) {
        if (error.code === 'ERR_BUFFER_TOO_LARGE') throw tooLarge();
        throw fail('FETCH', '素材压缩数据不完整');
      }
      if (!body.length) throw tooLarge();
    }
    signal.throwIfAborted();
    await check();
    return { size: body.length, resolvedUrl: url,
      value: Object.freeze({ url: original, status, contentType, bodyBase64: body.toString('base64') }) };
  } finally { response.destroy(); }
}

// Dependencies come only from the bytes of a checked stylesheet, never from a guest URL list.
export async function panelAsset(input, signal, check, gate) {
  const redirects = gate.enabled?.(input.card) === true ? 3 : 0;
  const first = await downloadPanelAsset(input, signal, check, redirects);
  if (input.kind !== 'css') return first;
  const overflow = () => fail('LIMIT', '样式依赖层数、数量或体积超限');
  let count = 0, remaining = limit - first.size;
  async function inline(entry, depth) {
    const css = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(entry.value.bodyBase64, 'base64'));
    const tokens = /\/\*[\s\S]*?\*\/|(@import\s+)(?:url\(\s*(['"]?)(.*?)\2\s*\)|(['"])(.*?)\4)|url\(\s*(['"]?)(.*?)\6\s*\)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gi;
    let output = '', offset = 0;
    for (const match of css.matchAll(tokens)) {
      const path = (match[3] ?? match[5] ?? match[7])?.trim();
      if (!path || /^(data:|blob:|#)/i.test(path)) continue;
      const kind = match[1] ? 'css' : 'binary';
      if (++count > 32 || kind === 'css' && depth >= 2) throw overflow();
      const target = new URL(path, entry.resolvedUrl);
      if (target.href.length > 2048 || target.protocol !== 'https:' || target.username || target.password || target.port ||
          target.hash || !target.hostname.includes('.') || /\.\d+\.?$/.test(target.hostname)) throw originError('dependency');
      const url = target.href;
      const guard = async () => { await check(); gate.resourceVersion?.(input.card, kind, url); };
      await guard();
      let child;
      try {
        child = await downloadPanelAsset({ kind, url }, signal, guard, redirects);
        await guard();
        if ((remaining -= child.size) < 0) throw overflow();
        if (kind === 'css') child = await inline(child, depth + 1);
        else if (!/^(image|font)\//.test(child.value.contentType)) throw fail('TYPE', '样式依赖仅接受字体和图片');
      } catch (error) { error.depth ??= depth + 1; throw error; }
      const { contentType, bodyBase64 } = child.value;
      output += css.slice(offset, match.index) + (match[1] ?? '') + 'url("data:' + contentType + ';base64,' + bodyBase64 + '")';
      if (output.length > limit) throw overflow();
      offset = match.index + match[0].length;
    }
    if (!offset) return entry;
    const data = Buffer.from(output + css.slice(offset));
    if (data.length > limit) throw overflow();
    return { size: data.length, value: Object.freeze({ ...entry.value, bodyBase64: data.toString('base64') }) };
  }
  return inline(first, 0);
}

export function createStPanelResourceHost({ gate, owner }) {
  const cache = new Map(), pending = new Map(), lifetime = new AbortController();
  let bytes = 0;
  async function load(input) {
    const footer = input?.templateId !== undefined;
    fields(input, footer ? ['card', 'scope', 'templateId', 'url', 'kind']
      : ['card', 'scope', 'messageId', 'panelIndex', 'sourceEntryId', 'url', 'kind']);
    const { card, scope, messageId, panelIndex, sourceEntryId, url, kind } = input;
    if (!owner || !scope || !['sillytavern', 'agent-tavern'].includes(card?.runtimeId)) throw scopeError();
    if (footer) {
      if (card.runtimeId !== 'sillytavern' || typeof input.templateId !== 'string' || !input.templateId ||
          kind !== 'binary' || gate.enabled?.(card) !== true) throw scopeError();
    } else if (!messageId || sourceEntryId === undefined || !Number.isSafeInteger(panelIndex) ||
        panelIndex < 0 || !types.has(kind)) throw scopeError();
    if (typeof url !== 'string' || url.length > 2048 || !URL.canParse(url)) throw originError();
    const address = new URL(url);
    if (address.href !== url || address.protocol !== 'https:' || address.port || address.username || address.password ||
        address.hash || !address.hostname.includes('.') || /\.\d+\.?$/.test(address.hostname)) throw originError();
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(15000)]);
    const grants = () => {
      if (gate.resourceVersion) return gate.resourceVersion(card,kind,url);
      const versions = ['card_iframe', 'network_fetch'].map(name => gate.grantVersion(card, name));
      if (versions.includes(undefined)) throw denied();
      return versions.join(':');
    };
    const version = grants();
    let issued;
    async function check() {
      const compatible = gate.enabled?.(card) === true;
      const publicResources = compatible && card.runtimeId === 'sillytavern' &&
        gate.externalAccess?.(card)?.effectiveMode === 'public' && gate.isGranted?.(card, 'panel_dynamic_code') === true;
      const current = await owner(input, compatible, publicResources);
      if (current === undefined || (issued !== undefined && current !== issued)) throw scopeError();
      issued = current;
      if (grants() !== version) throw denied();
      signal.throwIfAborted();
    }
    try {
      await waitForSignal(check, signal);
      const key = JSON.stringify([scope.workspaceId, scope.runtimeId, scope.workId, scope.sessionId, scope.branchId,
        card.cardRevision, version, kind, url]);
      let entry = cache.get(key);
      if (!entry) {
        if (!pending.has(key)) {
          if (pending.size >= 96) throw fail('LIMIT', '等待下载的素材过多');
          pending.set(key, panelAsset(input, signal, check, gate).finally(() => pending.delete(key)));
        }
        entry = await waitForSignal(() => pending.get(key), signal);
        await waitForSignal(check, signal);
      }
      if (!cache.delete(key)) bytes += entry.size;
      cache.set(key, entry);
      while (cache.size > 64 || bytes > 3 * limit) {
        const oldest = cache.keys().next().value;
        bytes -= cache.get(oldest).size;
        cache.delete(oldest);
      }
      return entry.value;
    } catch (error) {
      if (signal.aborted) throw fail('TIMEOUT', '面板素材请求超时或宿主已关闭');
      if (error.code === 'WEB_SSRF') throw Object.assign(originError(error[resourceStage]), { depth: error.depth });
      if (/^(ST_PANEL_RESOURCE_|ST_AUTHOR_PANEL_SCOPE|CUSTOM_UI_CAPABILITY_)/.test(error.code)) throw error;
      throw fail('FETCH', '面板素材未能读取');
    }
  }
  return { async load(input) {
    try { return await load(input); }
    catch (error) {
      error.resource = { kind: types.has(input?.kind) || input?.kind === 'binary' ? input.kind : 'unknown',
        ...(error[resourceStage] && { stage: error[resourceStage] }),
        ...(Number.isInteger(error.upstreamStatus) && { upstreamStatus: error.upstreamStatus }),
        ...(Number.isInteger(error.depth) && { depth: error.depth }) };
      throw error;
    }
  }, close() { lifetime.abort(); cache.clear(); bytes = 0; } };
}
