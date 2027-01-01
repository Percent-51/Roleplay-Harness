# ST 隔离舞台应用 v1

编译不执行脚本、不访问网络。前端从当前会话的 `compiled.stageApps` 取清单；空数组表示未识别到独立入口。不要把整份 compiled、原卡或宿主配置传给页面。

## 挂载入口

每项有 `kind: 'stage-app'`、`appId`（来源位置 + 摘要）、`source`（零基 scripts.N 或 regex_scripts.N）、`digest`（入口 UTF-8 原文 SHA-256 小写十六进制）、`bytes`、`enabled`、`entry`、`mountHints`、`bridgeApis`、`dynamicHints`、`remoteHints`。静态线索不代表授权；运行时加载、解压或求值可能产生其他依赖。

`bridgeApis` 包含直接调用、属性引用和字符串查找线索。`remoteHints` 只含 {kind, domain}（script、script-literal、fetch），不携带访问参数；`dynamicHints` 中 dynamic-import、dynamic-code、blob、gzip、network 表明运行时仍可能装载其他内容。只静态查看一层字面载荷，解压受 4 MiB 上限约束；`unpackedBytes` 为实际解压字节，不能替代原入口摘要。opaque-payload / unparsed-script 表示无法完整检查。

- `entry.kind = card-script`：index 定位助手脚本，按原顺序在本卡舞台装载。挂载提示来自开场注释与脚本标识的交集，不是宿主 CSS 选择器。`pendingRuntime.scriptDiagnostics` 中 kind 为 stage-app 的项以 appId 关联；blockers 仍描述旧后台更新路径。纯事件更新器继续走 QuickJS。
- `entry.kind = panel-document`：index 定位正则，frame 是其 srcdoc 序号。仅当命中且作者面板带同一 `stageAppId` 时就地接管，替代原面板，不启动第二份。摘要覆盖解实体后的整页，不覆盖外壳。分组装载器走原分组桥。
- 宿主调用 `resolveStageAppEntry(session.compiled, appId)`（stage-app-compiler.mjs）重验后取入口原文。未知、禁用、内容不符分别拒绝 ST_STAGE_APP_UNKNOWN / ST_STAGE_APP_DISABLED / ST_STAGE_APP_STALE。禁用的离线备份不能自动替代远程入口。禁止从消息、历史缓存或卡自报描述符取代码。

### 独立文档的显示区域

原 `iframe` 同时声明正整数 `width` 和 `height` 时，`panel-document` 的清单另带 `viewport: {width, height}`。这只描述作者设计的初始画幅，不改变入口摘要、签发或权限。内嵌时按可用宽度等比缩小，沿用面板高度边界；移动阅读区尽量展示整幅，沿用可读缩放下限，短屏可滚动到底部。重开与旋转都按同一规则计算，不把应用在旧视口内测得的内容高度反过来当作设计高度。不解析外框样式，也不从内页猜尺寸。缺一边或单位不明确时沿用内容测量。

兼容模式下，已绑定到本楼的独立文档可在用户操作中对文档根请求全屏。宿主只展开当前面板，保留自己的退出入口，不开启系统全屏或授予导航、同源等权限。页面从 `document.fullscreenElement` 和 `fullscreenchange` 得知实际状态。作者退出、宿主按钮或返回键都在同一帧内恢复阅读；没有真实手势、当前焦点或有效挂载时不进入。后台脚本与严格模式不接这条控制通道。

## 隔离和资源

舞台 iframe 的 sandbox 默认仅 `allow-scripts`，`referrerpolicy=no-referrer`。禁同源、顶层跳转、表单导航、下载、弹窗、宿主 DOM、宿主存储与原生接口。不传凭据、宿主路径、文件句柄、其他存档或真实父窗。只给舞台局部代理。不要把源码或动态数据拼进宿主 HTML。

作者面板会先检查宿主标识，再决定要不要显示专用提示。局部父页代理读取 `MyRPBridge` 或 `MyRPFontPrefs` 时返回 `undefined`，让作者继续渲染普通页面。这两个属性始终不可写，不查询实际父窗；需要原宿主服务、跨作品数据或写入权限的操作仍不能据此执行。

`authorGroupBootstrap(doc, parse, { sandboxMode })` 与 `installAuthorGroupFrames({ ..., sandboxMode })` 默认 compatible；strict 或未知值关闭动态装载，onBlocked 回报 ST_PANEL_DYNAMIC_CODE。模式由宿主传入，禁止从卡片读取。兼容时只在隔离子帧内装载本帧 Blob，选择器副本没有写桥；外层 CSP 需同步允许隔离帧 script-src 的 blob:、动态求值，以及使用 Worker 时的 worker-src blob:。子帧不能放宽继承的 CSP。两种模式都不授予网络或扣费权。

原本隐藏的分组装载器若在本帧创建了可操作 UI，兼容桥在作者文档内提供展开/收起按钮。展开只改变该子帧的可见性和尺寸，不移动其 DOM、不重启脚本、不授予新权限。

分组的子页可使用自己在本档的存储，不接触浏览器真实站点库。只有兼容模式下父级提供 `groupStorage` 才能装载。以签发时的静态帧序号和层级调用 `read(index, layer)`：原子帧为 `frame`，经固定原文核准的内页为同一控制帧序号下的 `nested`。返回 `undefined` 表示无租约，空数组才是可用的新数据。每次打开以本层自己的键值对执行 `install(rows, emit)`，先于作者首段脚本；临时会话值不持久化。

本地增删或清空只经当前帧原有的端口，在原楼、签发帧及当前连接仍有效时交给父级 `write(index, layer, edit)`。来源与层级不取自页面消息。重新打开内页时重新取值；已关闭的内页不能再写。此能力只属于本帧的 `window`，不把父文档或选择器副本变成可写对象，也不授予命令、站点数据或跨档访问能力。

分组内的表单可以在作者自己的页面里完成校验、确认和局部更新。只有兼容模式下，父级按原声明给该子帧签发了 `allow-forms`，组内才保留它；原作显式不允许时不补。选择器副本仍只读，没有写桥。内页每次打开都复用原控制帧签发的范围，内页自己的 sandbox 只能收窄。CSP `form-action 'none'` 始终禁止表单导航和提交到外部地址。该能力不同于下述把父页副本里的表单显示在控制帧内。

有些开场把按钮放在正文里，由控制帧在点击时向它看到的父页添加表单。兼容模式下，仅对同一组唯一签发的普通控制帧，把这一次真实按钮操作中新建的独立本地表单显示在该控制帧内。保留控件值、原脚本的事件监听和关闭入口，关闭后恢复控制帧原来占用的位置。表单的确认只触发原作处理，不能导航或向外投递；若原作随后请求发送，依然按这张卡、当前楼和当前授权处理，草稿不等于已发送。

原文副本、其他楼的记录、脚本、内联事件属性、外部资源和嵌套页面不能借表单进入显示页。没有玩家点击、多个控制帧或表单、只读副本、严格模式及下述固定内页不走此通道。授权撤回或原组卸载时沿用原有失效条件。

同一条显示规则也可以把固定入口按钮、隐藏控制器和内页声明在一起。按[原面板的控制器与入口核对规则](../html-author-panels.mjs)处理：从未展开的完整声明确认按钮和唯一的内嵌控制器，先净化外层，再按原位置恢复控制器。静态入口不能靠替换、拼接、示例或第二条规则补齐。可见的独立舞台仍按自己的入口运行。

内页须来自控制器内唯一可定位的固定原文。除直接字面量外，解码参数可引用同一词法范围中的单一字面量声明；不运行作者代码来推断，不猜改写、遮蔽或多页。挂载前仍逐项核对原文、文本槽、脚本和属性。玩家可通过原作按钮或组内的打开按钮进入，经核对的内页仅与本组控制器收发局部消息；两侧识别到的来源是局部对象，不是实际窗口。关闭、替换或离开后旧连接失效，不能借此代发、取宿主数据或访问别组。

若作者按钮通过取消隐藏来打开固定内页，玩家点组内的“返回正文”后，原按钮也能再次打开。只在当前控制器的隔离副本中还原这次点击解除的隐藏条件，且须仍是原页、原节点和原显示值。作者自己收起、切换来源或移走内页后，不替它再打开；其他按钮和仅填草稿的操作不能据此触发打开。

固定内页可直接播放原作内嵌的本地音视频。`audio`、`video` 及其直接子元素 `source` 的 `src` 可用 `data:audio/…` 或 `data:video/…`；`video` 的 `poster` 可用 `data:image/…`。内页只为媒体加载加入 `media-src data:`，仍受上层策略、设备解码能力与浏览器播放手势限制。不把媒体地址用于脚本、导航、任意元素或网络请求；打开、关闭和再次打开均按原固定内页核准。

若同一组的唯一固定控制器把正文、标题或选项说明写在选择器副本原有的空文字位置，作者面板按原节点显示这些文字及段落、行内强调等静态排版。目标在装载前锁定，限本条消息的原组；不转发选择器或 HTML，不创建按钮、链接、资源或事件。不能覆盖原文、已被其他逻辑接管的位置或隐藏数据。只读选择器、内页、多个控制器及已撤销的组没有这条显示通道。

有些作者给摘要写了初值，并在控制器取得本楼数据后改成现值，同时隐藏没有内容的备选按钮。仅在已获准的兼容模式、原组中只有一个固定内页控制器、旁边有唯一的静态操作区时，额外同步两种显示结果：

- 操作区内原有 `data-bind` 的纯文本位置只收纯文字。原来就是空的排版位置仍按上面的旧约定处理。没有绑定的标题、隐藏底稿、表单以及带子标签的已有内容不因此变成可写区域。
- 仅原来可用的静态按钮可随同一控制器隐藏或恢复。不复制事件、样式、禁用态或其他属性。原节点或绑定已被替换、可见内容已被其他逻辑改动、当前楼或控制帧失效时，旧副本不能接管。

只发布状态，或增减别的楼，不撤销当前楼的绑定。本楼撤回、改稿、记录改变或控制帧更换来源和授权后，这次签发永久失效；即使同号内容后来改回也不复用旧副本。

有的控制器会用 `getClientRects()` 判断操作区是否离开页面。选择器副本不参与布局，因此只沿原视口消息给该副本中对应的原操作区自身的布局尺寸。其余元素不取得几何数据，不传宿主对象或外层位置。关闭仍要求当前内页连接发来的消息使原控制器从显示转为隐藏；收到消息本身不代表关闭。普通表单、只读副本、严格模式或多个可能的控制器不取得这些新增能力。

行为对照：[CicaTavern 4.0.0](https://github.com/Shikasar7/CicaTavern/blob/24db6d21f03089f4c4ea54c607845b334e0570fd/web/compat.js)（AGPL-3.0-only）的消息副本与布局测量。本项目按已签发的原楼、节点、帧和端口独立同步，不传父页 DOM。 本页表单参考同版 [web/render.js](https://github.com/Shikasar7/CicaTavern/blob/24db6d21f03089f4c4ea54c607845b334e0570fd/web/render.js#L898) 对浏览器提交事件的说明；本项目只保留本地事件，仍禁止导航。

`pendingRuntime.remoteDocuments` 及 `remoteDocumentDomains` 单列整页，与 remoteScripts 分开。`authorPanel.resources` 的 {kind:'remote-document', domain, url} 仅声明静态、无凭据、无任意查询串的 HTTPS 页面，时间戳防缓存参数不参与身份。资源代理核对当前来源、类别、精确 URL、重定向每跳与网络策略，不带 Cookie 或鉴权头。整页按不可信内容隔离，禁止写入宿主或扩大成域名通配授权。

## 前端待接协议 st.stage/v1

1. 每次挂载新建 MessageChannel。握手核验签发的 iframe.contentWindow、opaque origin、一次随机票据和 appId，随后只用绑定端口。闭包锁定 workspaceId/runtimeId/workId/sessionId/branchId、定义版本、摘要、楼层与 Swipe，帧不得指定范围。
2. 帧发 `{id,method,args,revision}`，宿主回 `{id,result,revision}` 或 `{id,error:{code,message}}`。限制 JSON 大小、频率与并发，按端口去重 id，拒绝未知方法。用 createStSessionCardApi 的 subscribeEvents 广播 `{event,args,revision}`，eventOn 在帧内订阅，刷新快照后再广播。
3. getVariables / getChatMessages 只给本档公开副本。replaceVariables 走会话 API，复核权限、修订、楼层与 Swipe；updateVariablesWith 的函数只在帧内运行，回送 JSON 候选；禁止 global。triggerSlash 走已有命令白名单。草稿只填编辑器，实际发送另经 auto_send_message。
4. generate / generateRaw 是待接宿主代理。自动发送与生成必须有明确的用户开关；未授权不调用模型，斜杠也不得绕开。宿主固定通道、预算、次数和超时，拒绝帧传地址、密钥、请求头或工具配置；只回文本或脱敏错误。
5. 换卡、切档、换定义、切候选、撤权或销毁时先作废端口与待办，取消生成，退订、关闭端口、释放 Blob URL 和 iframe。回写前再次核验绑定，迟到回包无效；冷开按当前定义重建，不重放副作用。
