# 作者面板：加载已声明的静态资源和外部网页

v17、v27 给 `mountStAuthorPanel` 传 `loadPanelResource` 和 `readGrants`。端口从参数中取出 `signal` 交给本机 HTTP 客户端取消等待，剩余字段原样作 `input`。沿用已登录的同源 JSON POST `/api/rph-0.2/ui-capabilities`，请求体 `{instanceId,method:"loadPanelResource",input}`。返回 `ok:true` 时把 `value` 传给面板；失败时抛带 `error.code` 的错误，不回退浏览器直连。

- `card` = `stShellState.cardIdentity`（workspaceId、runtimeId、workId、cardRevision）；`scope` = `stShellState.scope`（workspaceId、runtimeId、workId、sessionId、branchId）。服务已打开的 ST 会话和 AT 展示面板。
- `messageId` 是助手楼 ID；`panelIndex` 从 0 开始，0 为 `authorPanel`，n 为 `additionalPanels[n-1]`；`sourceEntryId` 原样取该面板。`url`、`kind` 必须对应同一条资源声明或全兼容模式允许的同源派生项，类型为 `script | css | image | remote-document`。不传 HTML、声明表、请求头或凭据。
- `value` = `{url,status,contentType,bodyBase64}`，后者是不带 data URI 前缀的 Base64。只读公开 HTTPS。严格模式不跟随重定向；全兼容最多三次，仅允许同源，每跳复核。单次 15 秒、单件 8 MiB。客户端继续执行每面板 96 项、24 MiB 和使用前复核。宿主按卡版本、五维作用域、授权代次、URL 与类型隔离，最多 64 件、24 MiB 原始字节，关机清空。
- 在面板获准后，图片和样式按 `static_media` 核验；脚本和整页还须 `remote_script` 允许该域名。未勾选导入时的额外信任确认沿用当前设置，不等于逐卡拒绝。全兼容下也须通过地址、类型和大小校验。`ST_AUTHOR_PANEL_SCOPE` 表示面板来源失效，`CUSTOM_UI_CAPABILITY_DENIED` 表示授权不足，`ST_PANEL_RESOURCE_{UNDECLARED,ORIGIN,HTTP,TYPE,LIMIT,TIMEOUT,FETCH}` 表示实际读取失败。
- 资源读取的 `error.resource.stage` 只传失败环节：`url`、`dns-lookup`、`dns-policy`、`dns-synthetic-range` 或 `redirect`。合成地址不会因反复授权而放行。只有受信界面读取阶段；作者脚本仅收到错误码和通用消息。不展示 URL 查询串、解析结果、正文或路径。

## ST 会话底栏的静态素材（原策略）

底栏不属于某一楼。`loadPanelResource` 的另一种输入是 `{card,scope,templateId,url,kind:'binary'}`，不与楼的三个定位字段混用。只认默认兼容模式下本档同版本已签发的角色底栏。旧楼、AT、原脚本字符串、变量展开、替换捕获和同域派生地址均不能提供这份读取资格。只读原 HTML 的图片、音视频、海报、来源标签及样式内 `url()` 的固定 HTTPS 地址。宿主按 `card_iframe` 与 `static_media` 授权复核，在载入前后确认还是该声明；只接受已有图片、音视频及字体 MIME 白名单。不开通脚本网络；不把地址或加载失败当新权限请求。

隔离框启动后，由宿主按声明去重异步回填素材。未获准、明确仅本地、没有加载入口时不发请求；取回失败仅报对应资源。原脚本已经更换的图片、关闭或换档前的加载结果不覆盖当前显示。普通楼内资源的类型、声明和授权不变。

## 玩家明确解除外部限制时的动态媒体

在默认兼容模式中，只有当前生效的是 `externalAccess.effectiveMode === "public"`、隔离面板和本地脚本均获准时，本档同版、唯一原始角色底栏才可用已有 `binary` 接口读取运行中指定的公开 HTTPS 媒体。宿主按实际签发的底栏认定；请求不能自报来源或公开模式。普通模式仍按原始静态声明，明确限制、仅运行本地、换版或撤权后不继续。作品脚本不能设置请求头、方法、凭据或自行读取文件，不能借此发送聊天或生成图片。

作者用 `img.src`、音视频来源、海报和动态背景换图时，隔离页拿到的是经过校验的媒体，不是通用请求代理。允许的音频含 AAC。页面按本次挂载的资源授权代次读回；开始加载、交付和缓存命中时都核对授权。撤销后再授权也不能让旧响应覆盖玩家刚切换的画面。元素另选素材、移除或页面关闭后不回填旧内容。单件、整页和等待上限仍执行原约，超限报具体原因，不能记成已播放。

## 原面板中的字面图片

相对图片可有或没有字面查询串，二者是不同地址。写入按词法绑定核对：局部同名声明不影响外层，闭包改写外层目录或表项则不签发。单参查表可直接返回拼接结果，也可先存到局部变量。条件式只接受对该变量的固定 HTTP(S) 前缀判断（可忽略大小写），真支原值、假支目录加原值；只收语法上必走假支的相对项。不执行条件，不推断其他分支。

仅在全兼容模式下，宿主可从作者原始内联程序中静态识别同一作用域内的字面 HTTPS 目录和相对文件表。必须存在直接拼接该目录与该表项的取址表达式；按变量关联，不因同站、同段或名称相似而配对。只登记完整的被动图片地址，查询串按原文精确匹配。动态部分、路径越界、片段、脚本和音视频不从这里取得权限。后续显示仍须与原件的声明相交，保留既有授权、资源上限和撤权检查。

隔离帧中，脚本经 HTML 片段新增的图片只可按本帧收到的精确清单进入现有 image 请求。图片被替换或移除后，迟到的结果不能覆盖新内容。没有资源通道或清单时不新增加载行为。该清单不授予底栏、其他楼层、远程脚本或任意 fetch 权限。
