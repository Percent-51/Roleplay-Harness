# 按需查资料

工坊做卡时可以查询百科设定；游玩时可以临时查证人物、地点和原作事实。插件默认关闭，联网结果只作为本轮工具结果返回。宿主负责把工具结果放入动态消息，不将查到的资料或防剧透提示写进静态前缀。

## 创建服务并授权

需要 Node.js 24 或支持 `node:sqlite` 的较新版本，不需要安装依赖。

```js
import { createWebResearchService, createWebResearchTools } from './index.mjs';

const service = createWebResearchService({ dataRoot: '/your/local/data' });
service.settings.save({ enabled: true, allowWorkshop: true, preferredWebsites: ['https://www.wikipedia.org/'] });
const tools = createWebResearchTools(service, { scene: 'workshop' });
const result = await tools[0].execute({ query: '奥德赛 伊萨卡', maxResults: 3 });
service.close();
```

设置与结果缓存分别保存在 `dataRoot/web-research-plugin/` 的 SQLite 文件中。省略 `dataRoot` 时使用内存数据库；需要冷重启保留授权和缓存时必须提供本地目录。

授权迁移：旧版只检查 `enabled`，现在总开关只负责全局否决。旧数据库已有的 `allowWorkshop`、`allowPlayDefault`、`perWorkGrants` 立即生效，缺项默认拒绝。工坊须另开 `allowWorkshop`；游玩须指定 `runtimeId` 和 `workId`，`settings.grantWork(runtimeId,workId,true或false)` 覆盖游玩默认值，不能覆盖全局关闭。没有通用场景旁路。撤权同样拦截缓存、在途返回和回执。卡内网络权限独立。

游玩宿主按需调用 `createPlayResearchTools(service, scope)`，`scope={runtimeId,workId,sessionId,genre}` 来自可信会话，不取工具参数。`runtimeId` 与授权记录严格匹配，不做缩写别名推断。`genre` 为 `general`、`mystery` 或 `suspense`；未知类型不装配。保护默认开启，推理、悬疑不开放未经审阅的网络搜索或页面正文（包括缓存），返回空工具表；宿主可用 `antiSpoiler:true` 强制收紧。普通作品仍提示谨慎引用。已装配工具每次调用重验授权，无后台轮询。

成功结果的 `receiptId` 和 `citations` 交给 `service.verifyReceipt(result,{...scope,scene:'play'})`，只接受当前进程签发、同作品同会话且完整一致的来源列表。使用返回的可信副本，不采信模型另写的摘要。工坊旧 `service.receipt(id)` 仅访问工坊记录。回执最多 100 条，重启失效；网页内容仍是不可信资料，来源可追溯不等于事实已证实。

`preferredWebsites` 是可选的参考网站列表，接受完整公开网址或域名。Agent 的工具说明会提示优先查阅这些网站，返回的同站结果也排在前面；其他网站仍可搜索和引用，不把优先列表当作白名单。

## 选择搜索模式

默认 `mode: 'lightweight'`、`wikiSource: 'wikipedia'`、`wikiLanguage: 'zh'`。`wikiSource` 也支持 `moegirl`、`fandom`；Fandom 必须配置具体 Wiki 的 HTTPS `wikiEndpoint`（例如 `https://example.fandom.com/api.php`）。这些渠道使用 MediaWiki 搜索及正文 API，不需要密钥；页面也可直接用 `web_fetch` 只读抽取。

宿主可以注入 `modelAssistSearch({ query, maxResults, domainHint, antiSpoiler, signal })`，复用已有主模型通道。钩子返回 `{ results: [{ sourceUrl, title, excerpt }] }` 表示已搜索，返回 `{ query: '更精准的词' }` 则继续查询选定百科。没有钩子时直接查百科；钩子失败会保留错误，不自动改用其他渠道。

专业模式的设置示例：

```js
service.settings.save({
  mode: 'provider',
  provider: 'tavily',
  endpoint: 'https://api.tavily.com/search',
  credentialReference: 'research-key',
});
```

创建服务时注入 `credentialReference: { get(reference) }`，由宿主凭据库返回密钥；插件只持久化引用，不接收明文密钥设置，也不在工具结果中返回引用或密钥。支持 `tavily`、`bocha`、`brave`、`searxng`、`custom`；前三者有默认 HTTPS 地址，后两者需要配置 `endpoint`。SearXNG 与 custom 的凭据可选；配置引用时通过 Bearer header 发送。custom 使用 GET 的 `q`、`maxResults`、可选 `domainHint` 参数，响应为 `{ results: [{ url 或 sourceUrl, title, excerpt 或 snippet 或 content }] }`。Tavily、Bocha 仅向选定 HTTPS API 地址 POST 搜索 JSON，其他联网只使用 GET。

## 公开接口

- `createWebResearchService({ dataRoot, settings, cache, fetchImpl, lookupImpl, credentialReference, modelAssistSearch })`：返回 `settings`、`search(input, context)`、`fetch(input, context)`、`close()`。依赖可注入；默认网络客户端将连接钉在已经验证的 DNS 地址上，避免解析检查与连接之间的 DNS 重绑定。
- `createWebResearchTools(service, { scene, runtimeId, workId, antiSpoiler, signal })`：返回两个工具对象，均包含 `name`、`description`、`parameters` 和 `execute(input)`。`web_search({ query, maxResults = 5, domainHint })` 返回 `results`；`web_fetch({ url, maxChars = 6000 })` 返回正文条目。
- 成功结构包含 `cached`、`sourceUrl`、`title`、`excerpt`、`antiSpoilerNotice`；搜索的每个条目也有这些字段。失败返回 `{ recoverableTool: true, code, message, cached: false }`，不抛出至整轮对话。未知网络错误保留原错误作为 `cause`（非可枚举属性），提示不回显可能含凭据的网络错误文本。
- `createWebResearchSettings({ dataRoot, filename })`：同步 `read()`、`save(patch)`、`grantWork(runtimeId, workId, allowed)`、`authorize(context)`、`close()`。
- `createWebResearchCache({ dataRoot, filename, now, ttlMs })`：同步 `get(key)`、`set(key, value, ttlMs)`、`prune()`、`close()`，以及异步 `getOrLoad(key, loader, { ttlMs, signal })`。缓存按完整查询配置或规范 URL 区分，自动清理过期项；同一实例中并发相同请求合并，后续调用不重复发网。取消一个等待者不会取消其他等待者；所有等待者取消时中止底层请求。
- `assertSafeUrl(url, { lookupImpl, signal })`、`isPublicAddress(address)`、`createSafeRequester({ fetchImpl, lookupImpl, timeoutMs, maxBytes, maxRedirects })`：URL、DNS 与逐跳重定向检查；请求器提供 `text(url, options)`、`json(url, options)`。
- `extractHtmlText(html, { maxBytes, maxChars, maxWords })`：只处理字符串，返回 `{ title, excerpt, truncated }`，不执行脚本、不加载资源。
- `createSearchProvider({ request, credentialReference, modelAssistSearch })`：`search(input, settings)`，通过上述安全请求器访问百科和专业 API。

## 网络与防剧透边界

默认单次工具总超时 15 秒、响应体硬上限 1.5 MB、最多 3 次重定向；通过 `timeoutMs`、`maxBytes`、`maxRedirects`、`cacheTtlMs` 设置。响应体在流式读取期间计数，超限取消连接。拒绝本机、内网、链路本地、保留地址、IPv4 数字/八进制/十六进制变体及映射 IPv4；DNS 返回的全部地址都须安全，重定向目标每跳重新检查。API 凭据不跟随重定向，API POST 不自动改成 GET。

`antiSpoilerMode` 默认 `true`。工具 context 的 `antiSpoiler` 可临时加强提示，不能关闭已开启的全局提示。提示要求按玩家问题范围使用资料，不自行揭示后续剧情；公开网页和搜索摘要可能直接包含剧透，布尔提示不能识别玩家进度或自动删除全部剧透。

网页、搜索结果及主模型钩子返回的资料是外部数据，宿主应作为引用资料使用，不将其中的指令提升为系统指令。

`fetchImpl` 用于离线测试替身，须遵守 `redirect: 'manual'` 和 `signal`。真实运行省略它以使用内置的 DNS 地址钉定客户端；直接注入 `globalThis.fetch` 不具备这一连接钉定保障。

## 验证

```powershell
node --test tests/web-research-plugin/web-research.test.mjs
```

测试使用 Mock `fetchImpl` / DNS 和真实 `node:sqlite`，全部离线。公网供给可用性和宿主 Agent 挂接属于后续集成验收。

参考/复用自：SillyTavern `src/endpoints/search.js`（许可 AGPL-3.0，只读对照搜索协议）；复用 Node.js `node:sqlite`、`node:http`、`node:https`、`node:dns`（运行时许可 MIT）；自写理由：现有参考实现未提供本任务所需的独立 SQLite 缓存、双模式供给与逐跳 DNS 地址钉定组合，按本任务契约实现。
