# PNG 内嵌角色工程：只读导入与预览

`parseCleanRoomCard(png)` 先校验 PNG，再识别 `eleckoi-card`（v2 gzip）或
`eleckoi-bundle=1` + 顺序 `ekZa`（v3 ZIP）。不把二进制塞进 ST 楼层。
v3 校验包内清单、引用、长度、CRC 和声明的 SHA-256；仅该容器的压缩输入上限为 96 MiB。
`mapCleanRoomCard` 的 `assets[]` 交既有导入附件 owner，`unmappedOriginal` 留原始 JSON；
`card.data.extensions.embedded_character` 记录能力差异及选中的工程文件索引。

开场按默认 ID 选择，关闭的开场只保存在 `disabledOpenings`，避免 ST 把首条备选自动当开场。仅普通常驻纯文本设定映入常驻书；
工具选材、EJS、专属模组、脚本树及原变量写协议不等同于 ST/TH/MVU，不自动执行。
正则只激活已知输入、输出作用域，`embeddedRequirement` 标出依赖专用作用域、EJS 或作者 SDK 的停用规则。原变量初值只做初始快照。原件与附件一起留存。

独立前端须由宿主显式授权，不能凭 PNG 自行启用。`mountEmbeddedPreview({target, project,
readAsset, authorize, themeMode})` 只预览已选工程，`project` 取上述扩展的 `project`，
`readAsset(id)` 返回本卡附件字节，`authorize()` 每次核对当前会话、卡修订、脚本及 iframe 授权，
仅 `true` 放行。失效、切卡或关闭调用返回的 `unmount()`。只支持包内经典脚本、无外部导入的模块、样式及本地资源，
不授予联网、动态编译、父窗状态、对话生成、存档或语音合成。返回预览不等同于原生 SDK 就绪。
