const runtimeId = 'cooperative-rp-runtime';
const endpoint = '/api/cooperative-author-workshop';
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.length > 0;
const exactKeys = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const failure = (code, message, extra = {}) => ({ ok: false, error: { code, message, ...extra } });

export function createConfiguredCooperativeAuthorService(boot, { fetchImpl = globalThis.fetch } = {}) {
  if (boot === undefined) return undefined;
  if (boot?.enabled !== true || boot.runtimeId !== runtimeId || boot.endpoint !== endpoint) {
    throw new TypeError('Invalid cooperative author workshop capability');
  }
  async function post(method, input) {
    let response;
    try {
      response = await fetchImpl(`${endpoint}/${method}`, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
    } catch (error) {
      return failure('COOPERATIVE_AUTHOR_TRANSPORT_FAILED', error?.message || '工坊请求未收到回执。', { unknown: method === 'publish' });
    }
    let body;
    try { body = await response.json(); }
    catch { return failure('COOPERATIVE_AUTHOR_RESULT_INVALID', '工坊返回的回执无法读取。', { status: response.status, unknown: method === 'publish' }); }
    if (!response.ok || body?.ok !== true) {
      const error = body?.error;
      return failure(text(error?.code) ? error.code : `HTTP_${response.status}`,
        text(error?.message) ? error.message : `工坊返回 HTTP ${response.status}。`, {
          status: response.status, ...(method === 'publish' && response.status >= 500 ? { unknown: true } : {}),
          ...(Number.isSafeInteger(error?.line) ? { line: error.line } : {}), ...(text(error?.field) ? { field: error.field } : {}),
        });
    }
    return { ok: true, value: body.value };
  }
  return Object.freeze({ runtimeId,
    async preview(input) {
      const { mode, source, workId, version, baseVersion } = input;
      const result = await post('preview', { mode, source, workId, version, ...(baseVersion ? { baseVersion } : {}) });
      if (!result.ok) return result;
      const { confirmationId, preview } = result.value || {};
      if (!text(confirmationId) || !object(preview) || preview.代号 !== workId || (preview.新版本 ?? preview.版本) !== version) {
        return failure('COOPERATIVE_AUTHOR_RESULT_INVALID', '预览没有确认这份作品及版本，已拒绝发布。');
      }
      return { ok: true, value: { confirmationId, preview } };
    },
    async publish({ confirmationId, workId }) {
      const result = await post('publish', { confirmationId });
      if (!result.ok) return result;
      const target = result.value;
      if (!object(target) || target.runtimeId !== runtimeId || target.workId !== workId || !text(target.sessionId) || target.intent !== 'resume') {
        return failure('COOPERATIVE_AUTHOR_RESULT_INVALID', '发布没有返回同作品的准确新版会话，请核对此次发布。', { unknown: true });
      }
      return { ok: true, value: { runtimeId, workId: target.workId, sessionId: target.sessionId, intent: 'resume' } };
    },
    ...(boot.publicationOutcomeQuery === true && {
      capabilities: Object.freeze({ publicationOutcomeQuery: true }),
      async publicationOutcome({ confirmationId, workId }) {
        const result = await post('publication-outcome', { confirmationId });
        if (!result.ok) return result;
        const value = result.value;
        const invalid = () => failure('COOPERATIVE_AUTHOR_RESULT_INVALID', '只读发布查询未返回同确认的准确结果，确认与稿件保留。');
        if (!exactKeys(value, value?.state === 'published' ? ['confirmationId', 'state', 'target'] : ['confirmationId', 'state'])
          || value.confirmationId !== confirmationId) return invalid();
        if (value.state === 'unknown') return { ok: true, value: { confirmationId, state: 'unknown' } };
        const target = value.target;
        if (value.state !== 'published' || !exactKeys(target, ['runtimeId', 'workId', 'sessionId', 'intent'])
          || target.runtimeId !== runtimeId || target.workId !== workId || !text(target.sessionId)
          || target.sessionId.trim() !== target.sessionId || target.intent !== 'resume') return invalid();
        return { ok: true, value: { confirmationId, state: 'published', target: { ...target } } };
      },
    }),
  });
}
