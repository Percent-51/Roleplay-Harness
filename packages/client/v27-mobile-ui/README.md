# v27 手机客户端

同一前端入口供桌面宿主中的窄屏浏览器与后续 Android WebView 使用。视觉与导航以已定稿 `roleplay-harness-mobile` v27 为准：晴空清透、极夜赛博、小堡 V3、双态汉堡包、3:4 封面和星仪阅读底纹均保留。

## 运行与保存

宿主通过 `RPH02.mountRph02Client(container, bootstrap)` 挂载；也支持 `window.__RPH_02_BOOTSTRAP__` 配合 `#rph-02-root` 自动挂载。存在宿主启动参数时，书架、游玩、记忆、工坊、引擎、插件与设置使用现有桌面 API bridge，不能以本地演示数据代替后端回执。

无宿主启动参数时保留原型预览，用于对照视觉；其中的演示数据不写入正式存储。

翻译配置沿用现有插件页的字段排版，补齐桌面 API bridge 保存翻译供应商必需的 `endpoint` 与 `model` 两个输入。新增字段位于密钥输入前；“保存配置”调用 `translation.saveProvider` 和 `translation.saveOptions`，本楼“翻译”调用 `translation.translateText`，不再展示其他卡片的固定译文。

## 本轮完成判据

### v27 真后端修复与阅读交互

ST 预设为空时显示空态；预设、兼容开关、全局世界书与正则以宿主回执为保存依据。工坊编辑、里程碑、整卡与字段回滚使用原工作副本和审批接口；历史列表不生成本地示例版本。分叉与删除后重新读取真实会话。

单楼分叉与新建分支复用 `sessionManagement.forkSession`；ST 保存头中的字符串修订号在客户端读取边界转换为整数，供分支与单楼删除使用。宿主仍禁止删除开场白，普通玩家楼可单独删除并刷新正文。

游玩页纯外框操作保留故事流节点与已挂载 iframe；消息、会话、显示模式、主题或卡片授权改变时才更新对应内容。AT 诊断从当前作品与会话读取，无诊断时显示“暂无本轮诊断”，提交失败显示原始错误并解除发送锁。

正文与 ST 隔离显示共用现有 Showdown 表格转换。`[IGNORE]`、`<OpeningPlaceHolder/>` 与 `<gametxt>` 的协议包装从可见正文剥离，代码块中的字面示例保留；ST 已包成 HTML 段落的管道表格同样转换成 `<table>`。

设置 → 阅读外观提供“卡片互动与安全”：默认开启“导入的角色卡默认启用完整沙箱互动体验（推荐）”，打开角色卡时一次授权 `card_iframe`、`auto_send_message`、`network_fetch`，保留沙箱边界。游玩页只提供完整互动与纯文字的切换和设置入口，高级能力开关收进设置的折叠区。

宿主 `uiPrefs` 支持主题、字号与当前玩家人设的内容；完整玩家人设列表、当前人设 ID、阅读模式及默认互动偏好保存在同一浏览器、同一宿主地址的本地存储，不再绑定每次启动变化的宿主实例 ID。选择或修改当前人设同时保存 `uiPrefs.userPersona`，不会把宿主不支持的 ID、标签和列表字段当成已落盘；手动调整过的本卡高级授权不会在刷新后被默认完整互动覆盖。

复核时从[客户端挂载入口](entry.mjs)进入，在[移动宿主](host.mjs)的 `sendPlayMessage` 中核对请求字段、发送失败后的提示和解锁，再与[桌面 API 桥](../v17-desktop-ui/api-bridge.mjs)对照。只有收到后端确认，才把变化显示为已保存。

原开发回归使用隔离宿主和 Edge，按 DOM、布局与网络请求检查保存、冷刷新、回滚、节点保留和窄屏布局，不依赖截图。模型替身只用于检查请求与失败恢复。公开源码不含这组移动端回归和隔离数据，不能据此推定本版已通过浏览器目视或 Android 实机验收。

- 客户端构建沿用 `buildRph02Client`。
- 所有使用中的 PNG/WebP 内联到 `brand-assets.mjs`，单文件 bundle 不依赖原型资源目录。
- 修复世界书关键词类型、长词溢出、代码块转义、记忆屏蔽透底、窄屏底栏遮挡，以及快照、分支、引擎徽标、开场宏与串卡内容。
- 真实隔离宿主验证 `/rph-02`、LW 三作品、记忆与引擎配置、作品开局与只读租约资源；外部模型 Mock 的结果单独标注。
- 浏览器目视与 Android 实机验收另行记录，未执行的验证不能写成通过。

参考/复用自：本工程 `packages/client/v17-desktop-ui/api-bridge.mjs`、`workshop-session.mjs` 与桌面分叉流程（沿用项目许可）；Showdown:`packages/compatibility/st-compat/vendor/showdown.mjs`（MIT）；自写理由：补齐 v27 移动端事件接线与正文节点保留，视觉沿用用户提供的 `roleplay-harness-mobile` v27 原型。
