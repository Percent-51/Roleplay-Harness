/**
 * C50 thin client for the six fixed creator endpoints.
 * No session access, no disk access, no retry, no arbitrary paths.
 */
export const CREATOR_CLIENT_CONTRACT = 'c50-creator-client@1';

function clientError(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, stage: extra.stage ?? 'http', ...(extra.commitStatus ? { commitStatus: extra.commitStatus } : {}), ...(extra.unknown === true ? { unknown: true } : {}), ...(extra.action ? { action: extra.action } : {}), status: extra.status });
}

export function createCreatorClient({ fetchImpl = globalThis.fetch, token, origin = null, baseUrl = '' } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('creator client requires fetchImpl');
  if (typeof token !== 'string' || token === '') throw new Error('creator client requires a token');

  async function request(method, pathName, body) {
    const headers = { 'x-author-token': token };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (origin) headers.origin = origin;
    let response;
    try {
      response = await fetchImpl(baseUrl + pathName, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
    } catch (cause) {
      throw clientError('NETWORK_UNKNOWN', '网络结果未知；未自动重发。', { stage: 'network', commitStatus: 'unknown', status: null });
    }
    let parsed;
    try {
      parsed = await response.json();
    } catch {
      throw clientError('NETWORK_UNKNOWN', '服务响应无法确认；未自动重发。', { stage: 'network', commitStatus: 'unknown', status: response.status });
    }
    if (!response.ok || !parsed || parsed.ok !== true) {
      const safe = parsed?.error ?? {};
      throw clientError(safe.code ?? `HTTP_${response.status}`, typeof safe.message === 'string' ? safe.message : 'creator request failed', {
        stage: safe.stage ?? 'http',
        ...(safe.commitStatus ? { commitStatus: safe.commitStatus } : {}),
        ...(safe.unknown === true ? { unknown: true } : {}),
        ...(safe.action ? { action: safe.action } : {}),
        status: response.status
      });
    }
    return parsed.result;
  }

  const post = (pathName, body) => request('POST', pathName, body);
  return {
    contract: CREATOR_CLIENT_CONTRACT,
    getState: () => request('GET', '/api/creator/state'),
    propose: (authorInput) => post('/api/creator/propose', { authorInput }),
    revise: (binding, motive) => post('/api/creator/revise', { binding, motive }),
    reject: (binding, reason) => post('/api/creator/reject', { binding, reason }),
    confirm: (binding) => post('/api/creator/confirm', { binding }),
    reconcile: () => post('/api/creator/reconcile', {})
  };
}
