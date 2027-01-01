import { extractHtmlText } from './extract.mjs';
import { parseResearchUrl, researchError, waitForSignal } from './ssrf.mjs';

export const SEARCH_API_ENDPOINTS = Object.freeze({ tavily: 'https://api.tavily.com/search',
  bocha: 'https://api.bochaai.com/web-search', brave: 'https://api.search.brave.com/res/v1/web/search' });

function plain(text) {
  if (typeof text !== 'string') throw researchError('WEB_RESPONSE', '搜索结果的标题和摘要必须为文本。');
  return extractHtmlText(text, { maxChars: 6000 }).excerpt;
}

function normalizeResults(rows, maxResults, domainHint) {
  if (!Array.isArray(rows)) throw researchError('WEB_RESPONSE', '搜索接口缺少结果列表。');
  return rows.map(row => {
    const url = parseResearchUrl(row.sourceUrl ?? row.url);
    return { sourceUrl: url.href, title: plain(row.title ?? row.name ?? ''),
      excerpt: plain(row.excerpt ?? row.snippet ?? row.description ?? row.content ?? row.summary ?? '') };
  }).filter(row => !domainHint || new URL(row.sourceUrl).hostname === domainHint
    || new URL(row.sourceUrl).hostname.endsWith(`.${domainHint}`)).slice(0, maxResults);
}

export function createSearchProvider({ request, credentialReference, modelAssistSearch } = {}) {
  if (!request?.json) throw researchError('WEB_CONFIG', '搜索供给需要安全 JSON 请求器。');

  async function wikiSearch({ query, maxResults, domainHint, signal }, settings) {
    const endpoint = settings.wikiEndpoint || (settings.wikiSource === 'wikipedia'
      ? `https://${settings.wikiLanguage}.wikipedia.org/w/api.php`
      : settings.wikiSource === 'moegirl' ? 'https://zh.moegirl.org.cn/api.php' : '');
    if (!endpoint) throw researchError('WEB_CONFIG', '请先配置要查询的 Fandom Wiki API 地址。');
    const url = parseResearchUrl(endpoint);
    url.searchParams.set('action', 'query');
    url.searchParams.set('format', 'json');
    if (settings.wikiSource === 'wikipedia') {
      for (const [key, value] of Object.entries({ generator: 'search', gsrsearch: query, gsrlimit: maxResults,
        prop: 'extracts|info', inprop: 'url', exintro: '1', explaintext: '1', exchars: '6000' })) url.searchParams.set(key, value);
      const { data } = await request.json(url.href, { signal });
      if (data.error) throw researchError('WEB_RESPONSE', '百科 API 返回错误。', data.error);
      const pages = Object.values(data.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      return normalizeResults(pages.map(page => ({ title: page.title, excerpt: page.extract ?? '',
        sourceUrl: page.fullurl ?? `https://${settings.wikiLanguage}.wikipedia.org/wiki/${encodeURIComponent(page.title)}` })), maxResults, domainHint);
    }
    url.searchParams.set('list', 'search');
    url.searchParams.set('srsearch', query);
    url.searchParams.set('srlimit', maxResults);
    const { data } = await request.json(url.href, { signal });
    if (data.error || !Array.isArray(data.query?.search)) throw researchError('WEB_RESPONSE', '百科搜索未返回有效结果。', data);
    const results = [];
    for (const page of data.query.search.slice(0, maxResults)) {
      const parseUrl = new URL(endpoint);
      parseUrl.search = new URLSearchParams({ action: 'parse', format: 'json', page: page.title, prop: 'text|displaytitle' }).toString();
      const parsed = await request.json(parseUrl.href, { signal });
      if (parsed.data.error || !parsed.data.parse?.text) throw researchError('WEB_RESPONSE', '百科正文 API 未返回有效正文。', parsed.data);
      const html = typeof parsed.data.parse.text === 'string' ? parsed.data.parse.text : parsed.data.parse.text['*'];
      const extracted = extractHtmlText(html);
      results.push({ sourceUrl: new URL(`/wiki/${encodeURIComponent(page.title)}`, endpoint).href,
        title: plain(parsed.data.parse.displaytitle ?? page.title), excerpt: extracted.excerpt });
    }
    return normalizeResults(results, maxResults, domainHint);
  }

  async function professional(input, settings) {
    const { query, maxResults, domainHint, signal } = input;
    const endpoint = settings.endpoint || SEARCH_API_ENDPOINTS[settings.provider];
    if (!endpoint) throw researchError('WEB_CONFIG', '请配置 HTTPS JSON 搜索 API 地址。');
    const url = parseResearchUrl(endpoint);
    if (url.protocol !== 'https:') throw researchError('WEB_CONFIG', '搜索 API 必须使用 HTTPS。');
    const needsKey = ['tavily', 'bocha', 'brave'].includes(settings.provider);
    let key;
    const expectedPrefix = `web-research:${settings.provider}`;
    const refMatchesProvider = !settings.credentialReference
      || !settings.credentialReference.startsWith('web-research:')
      || settings.credentialReference === expectedPrefix;
    if (settings.credentialReference && (needsKey || refMatchesProvider)) {
      if (!credentialReference?.get) {
        if (needsKey) throw researchError('WEB_CREDENTIAL', '宿主尚未提供搜索凭据读取入口。');
      } else {
        key = await waitForSignal(() => credentialReference.get(settings.credentialReference), signal);
        if ((typeof key !== 'string' || !key) && needsKey) {
          throw researchError('WEB_CREDENTIAL', '搜索凭据引用不可用，请在宿主凭据库中配置。');
        }
        if (typeof key !== 'string' || !key) key = undefined;
      }
    } else if (needsKey) throw researchError('WEB_CREDENTIAL', '专业搜索需要宿主密钥引用，请先配置。');
    let options = { signal }, rows;
    if (settings.provider === 'tavily') {
      options = { ...options, method: 'POST', apiEndpoint: url.href, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ api_key: key, query, max_results: maxResults, search_depth: 'basic',
          include_answer: false, include_raw_content: false, ...(domainHint ? { include_domains: [domainHint] } : {}) }) };
    } else if (settings.provider === 'bocha') {
      options = { ...options, method: 'POST', apiEndpoint: url.href,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({ query, count: maxResults, summary: true, ...(domainHint ? { include: domainHint } : {}) }) };
    } else {
      url.searchParams.set('q', domainHint && settings.provider !== 'custom' ? `${query} site:${domainHint}` : query);
      if (settings.provider === 'brave') {
        url.searchParams.set('count', maxResults);
        options.headers = { 'x-subscription-token': key };
      } else if (settings.provider === 'searxng') {
        url.searchParams.set('format', 'json');
        if (key) options.headers = { authorization: `Bearer ${key}` };
      } else if (settings.provider === 'custom') {
        url.searchParams.set('maxResults', maxResults);
        if (domainHint) url.searchParams.set('domainHint', domainHint);
        if (key) options.headers = { authorization: `Bearer ${key}` };
      } else throw researchError('WEB_CONFIG', '未支持的专业搜索供给。');
      options.apiEndpoint = url.href;
    }
    const { data } = await request.json(url.href, options);
    if (settings.provider === 'bocha' && data.code !== undefined && data.code !== 200)
      throw researchError('WEB_RESPONSE', '博查 API 返回搜索错误。', data);
    if (settings.provider === 'tavily') rows = data.results;
    else if (settings.provider === 'bocha') rows = data.data?.webPages?.value;
    else if (settings.provider === 'brave') rows = data.web?.results;
    else rows = data.results;
    return normalizeResults(rows, maxResults, domainHint);
  }

  return Object.freeze({ async search(input, settings) {
    if (settings.mode === 'provider') return professional(input, settings);
    if (settings.mode !== 'lightweight') throw researchError('WEB_CONFIG', '未支持的搜索模式。');
    if (modelAssistSearch) {
      const assisted = await waitForSignal(() => modelAssistSearch(input), input.signal);
      if (Array.isArray(assisted?.results)) return normalizeResults(assisted.results, input.maxResults, input.domainHint);
      if (typeof assisted?.query !== 'string' || !assisted.query.trim())
        throw researchError('WEB_RESPONSE', '主模型查资料钩子须返回结果列表或精准检索词。');
      input = { ...input, query: assisted.query.trim() };
    }
    return wikiSearch(input, settings);
  } });
}
