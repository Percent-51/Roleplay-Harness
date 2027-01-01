export class NativeApi {
  constructor(baseUrl, fetchImpl = fetch) {
    this.baseUrl = baseUrl;
    this.fetch = fetchImpl;
    this.cookie = '';
    this.token = null;
  }

  async init() {
    const response = await this.fetch(`${this.baseUrl}/csrf-token`, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`ST csrf-token HTTP ${response.status}`);
    this.cookie = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    this.token = (await response.json()).token;
  }

  async post(route, body) {
    if (!this.token) await this.init();
    const multipart = body instanceof FormData;
    const response = await this.fetch(`${this.baseUrl}${route}`, {
      method: 'POST',
      headers: { Cookie: this.cookie, 'X-CSRF-Token': this.token, ...(!multipart && { 'Content-Type': 'application/json' }) },
      body: multipart ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw Object.assign(new Error(`ST ${route} HTTP ${response.status}`), { code: 'ST_NATIVE_HTTP' });
    const result = await response.json();
    if (result?.error) throw Object.assign(new Error(`ST ${route} returned error`), { code: 'ST_NATIVE_ERROR' });
    return result;
  }
}
