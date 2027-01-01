import { createWebResearchSettings } from './settings.mjs';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createWebResearchCache } from './cache.mjs';
import { extractHtmlText } from './extract.mjs';
import { createSearchProvider } from './providers.mjs';
import { createSafeRequester, parseResearchUrl, researchError, waitForSignal, WebResearchError } from './ssrf.mjs';

const spoilerNotice = '资料可能包含原作后续剧情。仅按玩家当前问题引用必要事实，不主动揭示后续情节。';

function toolFailure(error) {
  const known = error instanceof WebResearchError;
  const result = { recoverableTool: true, code: known ? error.code : 'WEB_FAILED',
    message: known ? error.message : '查资料失败，请检查网络或搜索供给；原始错误已保留供宿主诊断。', cached: false };
  Object.defineProperty(result, 'cause', { value: error });
  return result;
}

function integer(input, fallback, limit, name) {
  const value = input ?? fallback;
  if (!Number.isSafeInteger(value) || value < 1 || value > limit)
    throw researchError('WEB_INPUT', `${name} 必须是 1 到 ${limit} 的整数。`);
  return value;
}

export function createWebResearchService({ dataRoot, settings: injectedSettings, cache: injectedCache,
  fetchImpl, lookupImpl, credentialReference, modelAssistSearch } = {}) {
  const settings = injectedSettings ?? createWebResearchSettings({ dataRoot });
  const cache = injectedCache ?? createWebResearchCache({ dataRoot });
  const active = new Set();
  const receipts = new Map();
  let closed = false;

  function issue(value, { scene, runtimeId, workId, sessionId, genre, antiSpoiler }) {
    if (!runtimeId || !workId || !['play','workshop'].includes(scene) || (scene === 'play' && !sessionId)) return value;
    const citations = value.citations ?? [{ sourceUrl:value.sourceUrl, title:value.title, excerpt:value.excerpt,
      domain:new URL(value.sourceUrl).hostname, cached:value.cached }];
    if (!citations.length) return value;
    const receiptId = randomUUID();
    const scope = scene === 'play' ? {runtimeId, workId, sessionId, genre} : {runtimeId, workId};
    receipts.set(receiptId, { scene, scope, antiSpoiler, citations:structuredClone(citations) });
    if (receipts.size > 100) receipts.delete(receipts.keys().next().value);
    return { ...value, receiptId, citations };
  }

  function receipt(id, context = {scene:'workshop'}) {
    const row = receipts.get(id);
    if (!row || row.scene !== context?.scene) return;
    if ((row.scene === 'play' || context.runtimeId !== undefined || context.workId !== undefined) &&
      !Object.entries(row.scope).every(([key,value]) => context[key] === value)) return;
    if (!settings.authorize({scene:row.scene, ...row.scope, antiSpoiler:row.antiSpoiler || context.antiSpoiler}).allowed) return;
    return structuredClone({scope:row.scope, citations:row.citations});
  }

  async function run(context, operation) {
    context = { ...context };
    let timer, controller;
    try {
      if (closed) throw researchError('WEB_CLOSED', '查资料服务已关闭。');
      const authorization = settings.authorize(context);
      if (!authorization.allowed) throw researchError(authorization.code, authorization.message);
      const configured = settings.read();
      const expiresAt = performance.now() + configured.timeoutMs;
      controller = new AbortController(); active.add(controller);
      timer = setTimeout(() => controller.abort(researchError('WEB_TIMEOUT', '查资料超过时限，已中止；可稍后重试。')), configured.timeoutMs);
      const signal = context.signal ? AbortSignal.any([context.signal, controller.signal]) : controller.signal;
      const antiSpoiler = configured.antiSpoilerMode || context.antiSpoiler === true;
      const value = await waitForSignal(() => operation(configured, { signal, antiSpoiler }), signal);
      if (performance.now() >= expiresAt) throw researchError('WEB_TIMEOUT', '查资料超过时限，已中止；可稍后重试。');
      const current = settings.authorize(context);
      if (!current.allowed) throw researchError(current.code, current.message);
      return issue(value, context);
    } catch (error) { return toolFailure(error); }
    finally { clearTimeout(timer); if (controller) active.delete(controller); }
  }

  const search = (input = {}, context = {}) => run(context, async (configured, { signal, antiSpoiler }) => {
    if (typeof input.query !== 'string' || !input.query.trim() || input.query.length > 2000)
      throw researchError('WEB_INPUT', '请输入不超过 2000 字符的查资料问题。');
    const query = input.query.trim(), maxResults = integer(input.maxResults, 5, 20, 'maxResults');
    let domainHint;
    if (input.domainHint !== undefined) {
      if (typeof input.domainHint !== 'string' || !/^[a-z\d.-]+$/i.test(input.domainHint))
        throw researchError('WEB_INPUT', 'domainHint 请填写纯域名，不要填写路径或协议。');
      domainHint = parseResearchUrl(`https://${input.domainHint}`).hostname;
    }
    const key = JSON.stringify(['search', query, maxResults, domainHint ?? '', configured.mode, configured.provider,
      configured.endpoint, configured.credentialReference, configured.wikiSource, configured.wikiLanguage,
      configured.wikiEndpoint, configured.maxBytes, antiSpoiler, Boolean(modelAssistSearch)]);
    const { value, cached } = await cache.getOrLoad(key, async sharedSignal => {
      const request = createSafeRequester({ fetchImpl, lookupImpl, timeoutMs: configured.timeoutMs,
        maxBytes: configured.maxBytes, maxRedirects: configured.maxRedirects });
      const provider = createSearchProvider({ request, credentialReference, modelAssistSearch });
      return provider.search({ query, maxResults, domainHint, antiSpoiler, signal: sharedSignal }, configured);
    }, { ttlMs: configured.cacheTtlMs, signal });
    const antiSpoilerNotice = antiSpoiler ? spoilerNotice : '';
    const preferred = configured.preferredWebsites ?? [];
    const priority = row => {
      const host = new URL(row.sourceUrl).hostname;
      return preferred.some(site => {
        const siteHost = new URL(site).hostname;
        return host === siteHost || host.endsWith(`.${siteHost}`);
      }) ? 0 : 1;
    };
    const results = value.map(row => ({ ...row, cached, antiSpoilerNotice })).sort((a, b) => priority(a) - priority(b));
    const citations = results.map(({ title, sourceUrl, excerpt }) => ({ title, sourceUrl, excerpt, query, cached,
      domain: new URL(sourceUrl).hostname }));
    return { cached, sourceUrl: results[0]?.sourceUrl ?? '', title: results[0]?.title ?? '',
      excerpt: results[0]?.excerpt ?? '', antiSpoilerNotice, results, citations };
  });

  const fetchPage = (input = {}, context = {}) => run(context, async (configured, { signal, antiSpoiler }) => {
    const url = parseResearchUrl(input.url);
    const maxChars = integer(input.maxChars, 6000, 100_000, 'maxChars');
    // Store bounded raw text once so changing display length never fetches the URL again.
    const key = JSON.stringify(['url', url.href, configured.maxBytes, configured.maxRedirects]);
    const { value, cached } = await cache.getOrLoad(key, sharedSignal => {
      const request = createSafeRequester({ fetchImpl, lookupImpl, timeoutMs: configured.timeoutMs,
        maxBytes: configured.maxBytes, maxRedirects: configured.maxRedirects });
      return request.text(url.href, { signal: sharedSignal });
    }, { ttlMs: configured.cacheTtlMs, signal });
    const html = /^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i.test(value.contentType)
      || !value.contentType && value.data.includes('<');
    if (value.contentType && !html && !/^text\//i.test(value.contentType))
      throw researchError('WEB_CONTENT', '该网址不是 HTML 或纯文本资料，未抽取正文。');
    const extracted = html ? extractHtmlText(value.data, { maxBytes: configured.maxBytes, maxChars })
      : { title: '', excerpt: Array.from(value.data).slice(0, maxChars).join(''), truncated: Array.from(value.data).length > maxChars };
    return { ...extracted, cached, sourceUrl: value.sourceUrl, antiSpoilerNotice: antiSpoiler ? spoilerNotice : '' };
  });

  return Object.freeze({ settings, search, fetch: fetchPage, receipt,
    verifyReceipt(result, context) {
      if (!context?.scene) return;
      const row = receipt(result?.receiptId, context);
      if (!row || row.scope.runtimeId !== context.runtimeId || row.scope.workId !== context.workId ||
          !isDeepStrictEqual(row.citations, result.citations)) return;
      const sameSource = (source, citation) => ['title','sourceUrl','excerpt','cached'].every(k => source?.[k] === citation[k]);
      if (!sameSource(result, row.citations[0])) return;
      if ('query' in row.citations[0] && (!Array.isArray(result.results) || result.results.length !== row.citations.length ||
        !row.citations.every((citation,i) => sameSource(result.results[i],citation)))) return;
      return row;
    },
    close() {
      if (closed) return;
      closed = true;
      receipts.clear();
      for (const controller of active) controller.abort(researchError('WEB_CLOSED', '查资料服务已关闭。'));
      active.clear();
      if (!injectedCache) cache.close();
      if (!injectedSettings) settings.close();
    },
  });
}

export function createPlayResearchTools(service, {runtimeId, workId, sessionId, genre, antiSpoiler, signal} = {}) {
  const context = {scene:'play', runtimeId, workId, sessionId, genre, antiSpoiler, signal};
  if (typeof sessionId !== 'string' || !sessionId.trim() || !service.settings.authorize(context).allowed) return [];
  return createWebResearchTools(service, context);
}

export function createWebResearchTools(service, { scene, runtimeId, workId, sessionId, genre, antiSpoiler, signal } = {}) {
  const context = { scene, runtimeId, workId, sessionId, genre, antiSpoiler, signal };
  const preferred = service.settings.read().preferredWebsites ?? [];
  const referenceHint = preferred.length ? ` 优先参考：${preferred.join('、')}；必要时可查询其他公开网站。` : '';
  return [
    { name: 'web_search', description: `按需查询公开百科或搜索 API；返回来源、标题和摘要。${referenceHint}`,
      parameters: { type: 'object', properties: { query: { type: 'string' }, maxResults: { type: 'integer', minimum: 1, maximum: 20 },
        domainHint: { type: 'string', description: '可选的纯域名限定' } }, required: ['query'], additionalProperties: false },
      execute: input => service.search(input, context) },
    { name: 'web_fetch', description: `只读获取公开网页正文，不执行网页脚本。${referenceHint}`,
      parameters: { type: 'object', properties: { url: { type: 'string' }, maxChars: { type: 'integer', minimum: 1, maximum: 100_000 } },
        required: ['url'], additionalProperties: false }, execute: input => service.fetch(input, context) },
  ];
}
