import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseResearchUrl, researchError } from './ssrf.mjs';

export const WEB_RESEARCH_PROVIDERS = Object.freeze(['tavily', 'bocha', 'brave', 'searxng', 'custom']);
export const DEFAULT_WEB_RESEARCH_SETTINGS = Object.freeze({ enabled: false, allowWorkshop: false,
  allowPlayDefault: false, perWorkGrants: Object.freeze({}), antiSpoilerMode: true, mode: 'lightweight',
  preferredWebsites: Object.freeze([]),
  wikiSource: 'wikipedia', wikiLanguage: 'zh', wikiEndpoint: '', provider: 'tavily', endpoint: '',
  credentialReference: '', timeoutMs: 15_000, maxBytes: 1_500_000, maxRedirects: 3, cacheTtlMs: 3_600_000 });

const scopeId = id => typeof id === 'string' && id.trim() === id && !!id && !/[:\x00-\x1f]/.test(id);

function validate(value) {
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(DEFAULT_WEB_RESEARCH_SETTINGS, key)) throw researchError('WEB_CONFIG', `不支持的查资料设置：${key}。`);
  }
  for (const key of ['enabled', 'allowWorkshop', 'allowPlayDefault', 'antiSpoilerMode']) {
    if (typeof value[key] !== 'boolean') throw researchError('WEB_CONFIG', `${key} 必须为布尔开关。`);
  }
  for (const key of ['timeoutMs', 'maxBytes', 'maxRedirects', 'cacheTtlMs']) {
    if (!Number.isSafeInteger(value[key]) || value[key] < (key === 'maxRedirects' ? 0 : 1))
      throw researchError('WEB_CONFIG', `${key} 必须为有效整数。`);
  }
  if (!['lightweight', 'provider'].includes(value.mode) || !WEB_RESEARCH_PROVIDERS.includes(value.provider)
    || !['wikipedia', 'moegirl', 'fandom'].includes(value.wikiSource)
    || typeof value.wikiLanguage !== 'string' || !/^[a-z]{2,12}(?:-[a-z]{2,12})?$/.test(value.wikiLanguage))
    throw researchError('WEB_CONFIG', '请提供有效的搜索模式、供给名称和百科语言。');
  if (!value.perWorkGrants || Array.isArray(value.perWorkGrants) || typeof value.perWorkGrants !== 'object'
    || Object.entries(value.perWorkGrants).some(([key, allowed]) => key.split(':').length !== 2 ||
      !key.split(':').every(scopeId) || typeof allowed !== 'boolean'))
    throw researchError('WEB_CONFIG', '单卡授权必须使用 runtimeId:workId 与布尔开关。');
  if (typeof value.credentialReference !== 'string') throw researchError('WEB_CONFIG', '凭据必须使用宿主引用标识。');
  if (!Array.isArray(value.preferredWebsites) || value.preferredWebsites.some(site => typeof site !== 'string' || !site.trim()))
    throw researchError('WEB_CONFIG', '优先参考网站请填写网址或域名列表。');
  value.preferredWebsites = [...new Set(value.preferredWebsites.map(site => {
    const text = site.trim();
    return parseResearchUrl(/^https?:\/\//i.test(text) ? text : `https://${text}`).href;
  }))];
  for (const key of ['endpoint', 'wikiEndpoint']) {
    if (typeof value[key] !== 'string') throw researchError('WEB_CONFIG', `${key} 必须为 HTTPS 网址。`);
    if (!value[key]) continue;
    const url = parseResearchUrl(value[key]);
    if (url.protocol !== 'https:' || url.search || url.hash)
      throw researchError('WEB_CONFIG', 'API 地址必须为 HTTPS，不能包含查询参数或凭据。');
    value[key] = url.href;
  }
  if (value.wikiEndpoint) {
    const hostname = new URL(value.wikiEndpoint).hostname;
    const sourceHost = value.wikiSource === 'wikipedia' ? /^(?:[a-z-]+\.)?wikipedia\.org$/
      : value.wikiSource === 'moegirl' ? /^(?:[a-z-]+\.)?moegirl\.org\.cn$/ : /^[a-z0-9-]+\.fandom\.com$/;
    if (!sourceHost.test(hostname)) throw researchError('WEB_CONFIG', '百科 API 地址必须属于所选百科站点。');
  }
  return value;
}

export function createWebResearchSettings({ dataRoot,
  filename = dataRoot ? join(dataRoot, 'web-research-plugin/settings.sqlite') : ':memory:' } = {}) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
  const db = openSqlite(filename);
  db.exec('CREATE TABLE IF NOT EXISTS research_settings (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL)');
  const read = () => {
    const saved = JSON.parse(db.prepare('SELECT value FROM research_settings WHERE id=1').get()?.value ?? '{}');
    // Earlier hosts stored null after clearing a key.
    if (saved.credentialReference === null) saved.credentialReference = '';
    return { ...structuredClone(DEFAULT_WEB_RESEARCH_SETTINGS), ...saved };
  };
  const save = patch => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw researchError('WEB_CONFIG', '请提供查资料设置对象。');
    const next = validate({ ...read(), ...structuredClone(patch) });
    db.prepare('INSERT INTO research_settings VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(JSON.stringify(next));
    return read();
  };
  let closed = false;
  return Object.freeze({ read, save,
    grantWork(runtimeId, workId, allowed) {
      if (!scopeId(runtimeId) || !scopeId(workId) || typeof allowed !== 'boolean')
        throw researchError('WEB_CONFIG', '请提供准确的 runtimeId、workId 与授权开关。');
      return save({ perWorkGrants: { ...read().perWorkGrants, [`${runtimeId}:${workId}`]: allowed } });
    },
    authorize({ scene, runtimeId, workId, genre, antiSpoiler } = {}) {
      const value = read();
      if (value.enabled !== true) return { allowed: false, code: 'WEB_DISABLED', message: '联网查资料默认关闭，请先在插件设置中开启。' };
      if (scene === 'workshop' && value.allowWorkshop === true) return { allowed:true };
      if (scene === 'play' && scopeId(runtimeId) && scopeId(workId)) {
        const key = `${runtimeId}:${workId}`;
        const allowed = Object.hasOwn(value.perWorkGrants, key) ? value.perWorkGrants[key] : value.allowPlayDefault;
        if (allowed === true) {
          if (!['general','mystery','suspense'].includes(genre) || (genre !== 'general' && (value.antiSpoilerMode || antiSpoiler === true)))
            return { allowed:false, code:'WEB_SPOILER_GUARD', message:'作品类型未确认或处于防剧透模式，不能直接查阅网络资料。' };
          return { allowed:true };
        }
      }
      return { allowed:false, code:'WEB_PERMISSION', message:'请先授予该工坊或游玩作品联网权限。' };
    },
    close() { if (!closed) { closed = true; db.close(); } },
  });
}
