import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

export class WebResearchError extends Error {}

export function researchError(code, message, cause) {
  const error = Object.assign(new WebResearchError(message), { code });
  if (cause !== undefined) Object.defineProperty(error, 'cause', { value: cause });
  return error;
}

/** Public unicast only; mapped/translated IPv4 and transition ranges are rejected. */
export function isPublicAddress(address) {
  const family = isIP(address);
  if (family === 4) {
    const [a, b, c] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224
      || a === 100 && b >= 64 && b <= 127 || a === 169 && b === 254
      || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168
      || a === 192 && b === 0 || a === 192 && b === 88 && c === 99
      || a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)
      || a === 203 && b === 0 && c === 113);
  }
  if (family !== 6) return false;
  if (address.includes('.')) return false;
  const halves = address.split('::');
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves[1] ? halves[1].split(':') : [];
  const groups = halves.length === 2 ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left;
  const [first, second] = groups.map(group => Number.parseInt(group, 16));
  // Global unicast 2000::/3, excluding documentation and transition encodings.
  if (!(first >= 0x2000 && first <= 0x3fff)) return false;
  return !(first === 0x2001 && (second < 0x200 || second === 0xdb8)
    || first === 0x2002 || first === 0x3fff && second < 0x1000);
}

export function parseResearchUrl(input) {
  if (typeof input !== 'string' || /[\u0000-\u0020\u007f\\]/.test(input))
    throw researchError('WEB_SSRF', '网址含非法字符，已阻止联网。');
  let url;
  try { url = new URL(input); } catch (cause) { throw researchError('WEB_SSRF', '请提供完整的 http 或 https 网址。', cause); }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password)
    throw researchError('WEB_SSRF', '仅允许不含账号密码的 http 或 https 公开网址。');
  const authority = input.match(/^https?:\/\/([^/?#]+)/i)?.[1];
  if (!authority) throw researchError('WEB_SSRF', '请提供完整的 http 或 https 网址。');
  const rawHost = authority.startsWith('[') ? authority.slice(1, authority.indexOf(']')) : authority.split(':')[0];
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (isIP(hostname) === 4 && rawHost !== hostname)
    throw researchError('WEB_SSRF', '已阻止数字、八进制或十六进制 IP 变体。');
  if (hostname === 'localhost' || /\.(?:localhost|local|internal|lan|home|test|invalid)$/.test(hostname)
    || !isIP(hostname) && !hostname.includes('.') || isIP(hostname) && !isPublicAddress(hostname))
    throw researchError('WEB_SSRF', '已阻止本机、内网、链路本地或保留地址。');
  url.hash = '';
  return url;
}

export async function waitForSignal(operation, signal) {
  signal?.throwIfAborted();
  if (!signal) return await operation();
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(signal.reason ?? researchError('WEB_ABORTED', '查资料已取消。'));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try { return await Promise.race([Promise.resolve().then(operation), aborted]); }
  finally { signal.removeEventListener('abort', onAbort); }
}

export async function assertSafeUrl(input, { lookupImpl = lookup, signal } = {}) {
  const url = parseResearchUrl(input), hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  // Only public domain DNS results may use the Clash/Mihomo TUN Fake-IP pool.
  // Literal 198.18.0.0/15 access remains rejected by parseResearchUrl; no other private range is allowed.
  const publicDomain = !isIP(hostname) && hostname.length <= 253 && hostname.split('.').every(label =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
  const isClashFakeIp = (addr) => {
    const fam = isIP(addr);
    if (fam === 4) return /^198\.(?:18|19)\./.test(addr);
    if (fam === 6 && !addr.includes('.')) {
      return addr.toLowerCase().startsWith('fdfe:dcba:9876:');
    }
    return false;
  };
  const addresses = isIP(hostname) ? [{ address: hostname, family: isIP(hostname) }]
    : await waitForSignal(() => lookupImpl(hostname, { all: true, verbatim: true }), signal);
  if (!Array.isArray(addresses) || !addresses.length || addresses.some(row => !(isPublicAddress(row.address)
    || publicDomain && isClashFakeIp(row.address))
    || row.family !== isIP(row.address)))
    throw researchError('WEB_SSRF', '域名解析到内网或非公开地址，已阻止联网。');
  return { url, addresses };
}

/** Connect using the validated address, retaining the hostname for Host and TLS SNI. */
function pinnedFetch(url, { method, headers, body, signal, addresses }) {
  return new Promise((resolve, reject) => {
    const connect = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = connect(url, { method, headers, signal, agent: false,
      lookup(_hostname, options, callback) {
        const selected = addresses.filter(row => !options.family || row.family === options.family);
        const rows = selected.length ? selected : addresses;
        if (options.all) callback(null, rows);
        else callback(null, rows[0].address, rows[0].family);
      },
    }, res => {
      const responseHeaders = new Headers();
      for (const [key, value] of Object.entries(res.headers)) {
        if (value !== undefined) responseHeaders.set(key, Array.isArray(value) ? value.join(', ') : value);
      }
      resolve({ status: res.statusCode, headers: responseHeaders, body: res,
        cancel() { res.destroy(); req.destroy(); } });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function cancelBody(response) {
  if (response.cancel) response.cancel();
  else if (response.body?.cancel) void response.body.cancel().catch(() => {});
  else response.body?.destroy?.();
}

async function readBody(response, maxBytes, signal) {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await cancelBody(response);
    throw researchError('WEB_BODY_LIMIT', '网页响应超过字节上限，已停止读取。');
  }
  if (!response.body) return '';
  const chunks = [];
  let bytes = 0;
  try {
    if (response.body.getReader) {
      const reader = response.body.getReader();
      try {
        while (true) {
          const { value, done } = await waitForSignal(() => reader.read(), signal);
          if (done) break;
          bytes += value.byteLength;
          if (bytes > maxBytes) throw researchError('WEB_BODY_LIMIT', '网页响应超过字节上限，已停止读取。');
          chunks.push(Buffer.from(value));
        }
      } catch (error) { void reader.cancel().catch(() => {}); throw error; }
      finally { reader.releaseLock(); }
    } else {
      const iterator = response.body[Symbol.asyncIterator]();
      while (true) {
        const { value, done } = await waitForSignal(() => iterator.next(), signal);
        if (done) break;
        const chunk = Buffer.from(value);
        bytes += chunk.length;
        if (bytes > maxBytes) throw researchError('WEB_BODY_LIMIT', '网页响应超过字节上限，已停止读取。');
        chunks.push(chunk);
      }
    }
    return Buffer.concat(chunks).toString('utf8');
  } catch (error) { await cancelBody(response); throw error; }
}

export function createSafeRequester({ fetchImpl, lookupImpl = lookup, timeoutMs = 15_000,
  maxBytes = 1_500_000, maxRedirects = 3 } = {}) {
  for (const [key, value] of Object.entries({ timeoutMs, maxBytes, maxRedirects })) {
    if (!Number.isSafeInteger(value) || value < (key === 'maxRedirects' ? 0 : 1))
      throw researchError('WEB_CONFIG', `${key} 必须为有效整数。`);
  }
  async function text(input, { method = 'GET', headers = {}, body, signal: parentSignal, apiEndpoint } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(researchError('WEB_TIMEOUT', '查资料超过时限，已中止；可稍后重试。')), timeoutMs);
    const signal = parentSignal ? AbortSignal.any([parentSignal, controller.signal]) : controller.signal;
    try {
      const initial = parseResearchUrl(input);
      if (!['GET', 'POST'].includes(method) || method === 'GET' && body !== undefined
        || method === 'POST' && (!apiEndpoint || initial.protocol !== 'https:' || parseResearchUrl(apiEndpoint).href !== initial.href))
        throw researchError('WEB_METHOD', '只允许只读 GET；搜索 POST 必须发往明确配置的 HTTPS API 地址。');
      if (apiEndpoint && (initial.protocol !== 'https:' || parseResearchUrl(apiEndpoint).href !== initial.href))
        throw researchError('WEB_METHOD', '搜索 API 仅允许配置的 HTTPS 地址。');
      const requestHeaders = new Headers(headers);
      requestHeaders.set('user-agent', 'Mozilla/5.0 WebResearch/1.0');
      const authenticated = ['authorization', 'x-subscription-token', 'cookie'].some(name => requestHeaders.has(name));
      let target = initial.href;
      for (let hop = 0; ; hop++) {
        const { url, addresses } = await assertSafeUrl(target, { lookupImpl, signal });
        const operation = () => fetchImpl ? fetchImpl(url.href, { method, headers: Object.fromEntries(requestHeaders),
          body, signal, redirect: 'manual' }) : pinnedFetch(url, { method, headers: Object.fromEntries(requestHeaders), body, signal, addresses });
        // An injected transport may ignore abort; late responses still release their body.
        const pending = Promise.resolve().then(operation);
        pending.then(response => { if (signal.aborted) void cancelBody(response); }, () => {});
        const response = await waitForSignal(() => pending, signal);
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const location = response.headers.get('location');
          await cancelBody(response);
          if (!location) throw researchError('WEB_REDIRECT', '网页重定向缺少目标地址。');
          if (apiEndpoint || authenticated || method !== 'GET') throw researchError('WEB_REDIRECT', '带凭据或搜索 API 的重定向已阻止，凭据不会转发。');
          if (hop >= maxRedirects) throw researchError('WEB_REDIRECT', '网页重定向次数超过上限。');
          if (/[\u0000-\u0020\u007f\\]/.test(location)) throw researchError('WEB_SSRF', '重定向网址含非法字符，已阻止联网。');
          const resolved = /^[a-z][a-z\d+.-]*:/i.test(location) ? location
            : location.startsWith('//') ? `${url.protocol}${location}` : new URL(location, url).href;
          target = parseResearchUrl(resolved).href;
          continue;
        }
        if (response.status < 200 || response.status >= 300) {
          await cancelBody(response);
          throw researchError('WEB_HTTP', `查资料请求失败：HTTP ${response.status}。`);
        }
        const data = await readBody(response, maxBytes, signal);
        return { data, sourceUrl: url.href, contentType: response.headers.get('content-type') ?? '' };
      }
    } finally { clearTimeout(timer); }
  }
  return Object.freeze({ text, async json(url, options) {
    const result = await text(url, options);
    try { return { ...result, data: JSON.parse(result.data) }; }
    catch (cause) { throw researchError('WEB_RESPONSE', '搜索接口未返回有效 JSON。', cause); }
  } });
}
