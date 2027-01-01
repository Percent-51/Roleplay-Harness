import { runtimeError } from './adapter.mjs';

/** Authenticate only against this managed instance's announced URL. */
export function createNativeApi({ service, request = fetch } = {}) {
  let current = null;
  function assertGeneration(entry) {
    if (service.webUrl !== entry) throw runtimeError('DSHT_NATIVE_GENERATION_CHANGED', '原生宿主已换代，请重新核对工作副本', true);
  }
  function collect(session, response) {
    for (const value of response.headers.getSetCookie?.() || []) {
      const first = value.split(';', 1)[0], at = first.indexOf('=');
      if (at > 0) session.cookies.set(first.slice(0, at), first.slice(at + 1));
    }
  }
  function headers(session, extra = {}) {
    return { Cookie: [...session.cookies].map(([key, value]) => `${key}=${value}`).join('; '), Origin: session.origin, ...extra };
  }
  async function exchange(session) {
    const { entry, origin } = session;
    let url = new URL(entry);
    for (let redirects = 0; redirects <= 4; redirects++) {
      assertGeneration(entry);
      const response = await request(url, { redirect: 'manual', headers: headers(session), signal: AbortSignal.timeout(10000) });
      await response.body?.cancel();
      assertGeneration(entry);
      collect(session, response);
      if (response.status >= 300 && response.status < 400) {
        const next = new URL(response.headers.get('location'), url);
        if (next.origin !== origin) throw runtimeError('DSHT_AUTH_REDIRECT', '原生认证不得跳转到其他来源');
        url = next; continue;
      }
      if (!response.ok) throw runtimeError('DSHT_AUTH', `原生认证HTTP ${response.status}`);
      return session;
    }
    throw runtimeError('DSHT_AUTH_REDIRECT', '原生认证重定向未完成');
  }
  function authenticate(entry) {
    if (!entry) throw runtimeError('DSHT_UNAVAILABLE', '原生实例未提供本次访问地址');
    if (current?.entry === entry) return current.ready;
    const session = { entry, origin: new URL(entry).origin, cookies: new Map(), ready: null };
    current = session;
    // Publish the pending exchange before any request; all callers in this generation share it.
    session.ready = Promise.resolve().then(() => exchange(session)).catch(error => {
      if (current === session) current = null;
      throw error;
    });
    return session.ready;
  }
  async function post(path, body, contentType = 'application/json') {
    const entry = service.webUrl;
    const session = await authenticate(entry);
    assertGeneration(entry);
    const response = await request(new URL(path, entry), {
      method: 'POST', redirect: 'manual', headers: headers(session, { 'Content-Type': contentType }),
      body: contentType === 'application/json' ? JSON.stringify(body) : body,
      signal: AbortSignal.timeout(60000),
    });
    // A rejected POST retains its original result and is never replayed. The
    // next caller can authenticate again; a late 401 cannot clear a newer jar.
    if (response.status === 401 && current === session) current = null;
    const text = await response.text();
    assertGeneration(entry);
    if (current === session) collect(session, response);
    let value;
    try { value = JSON.parse(text); }
    catch { throw runtimeError('DSHT_NATIVE_HTTP', `原生请求${path}返回非JSON（HTTP ${response.status}）`); }
    if (!response.ok || value?.ok !== true) {
      const error = runtimeError(value?.code || value?.errorCode || value?.error?.code || 'DSHT_NATIVE_HTTP', typeof value?.error === 'string' ? value.error : value?.error?.message || value?.message || `原生请求${path}失败（HTTP ${response.status}）`, value?.error?.retryable === true);
      error.statusCode = response.status;
      throw error;
    }
    return value;
  }
  return {
    async rpc(method, args = {}) {
      if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(method)) throw new TypeError('Native method must be a simple RPC identifier');
      return post(`/api/dsh-tavern/${method}`, args);
    },
    bridge: async input => (await post('/api/roleplay-harness-native', input)).value,
    importCard: bytes => post('/api/dsh-tavern/card-upload', bytes, 'application/octet-stream'),
    async exportDshCard({ workId }) {
      if (typeof workId !== 'string' || !workId) throw new TypeError('Native card workId required');
      const entry = service.webUrl;
      const session = await authenticate(entry);
      assertGeneration(entry);
      const url = new URL('/api/dsh-tavern/card-export', entry);
      url.search = new URLSearchParams({ path: workId, format: 'dshcard' });
      const response = await request(url, { method: 'GET', redirect: 'manual', headers: headers(session), signal: AbortSignal.timeout(60000) });
      if (response.status === 401 && current === session) current = null;
      const contentType = response.headers.get('content-type');
      const length = response.headers.get('content-length');
      const size = Number(length);
      if (service.webUrl !== entry || response.status !== 200 || contentType !== 'application/zip' ||
          !length || !Number.isSafeInteger(size) || size <= 0 ||
          !/^attachment;\s*filename="card\.dshcard"(?:;|$)/i.test(response.headers.get('content-disposition') ?? '')) {
        await response.body?.cancel();
        assertGeneration(entry);
        const error = runtimeError('DSHT_CARD_EXPORT_HTTP', `原生 .dshcard 下载未确认（HTTP ${response.status}）`);
        error.statusCode = response.status;
        throw error;
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      assertGeneration(entry);
      if (current === session) collect(session, response);
      if (bytes.length !== size) throw runtimeError('DSHT_CARD_EXPORT_INCOMPLETE', '原生人物卡文件大小与回执不一致');
      return { bytes, contentType };
    },
  };
}
