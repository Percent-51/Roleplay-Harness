# 第二批插件在桌面宿主中的行为

上下文看板记录每次模型实际回执，工坊工具续轮分别计数；聚合回执不再次累计，也不覆盖最新请求的 `lastTurn`。未上报输入或输出 Token 时不生成虚构调用。模型目录有真实窗口时优先使用，否则沿用插件的估测标记。分块没有 Token 证据时保留未归因，不把字符估算当实测。

`contextInsight` 提供 `readSettings/saveSettings/readSession/readSevenDay`，会话缺省分支为 `main`。`webResearch` 提供 `readSettings/saveSettings/grantWork/clearCache/testSearch`，总开关之外还需要工坊或游玩授权（详见 [Batch 2](docs/rph-0.2-api.md#游玩联网)）；可选 `preferredWebsites` 只决定参考优先级，不限制可访问网站。单卡授权优先于游玩默认值；卡内 iframe 的网络授权保持独立。`visionBridge` 提供 `readSettings/saveSettings/clearKey/testAnalyze`。凭据只经过 Windows Credential Reference，RPC 返回状态，不返回密钥。

四个服务由可信 bootstrap 创建，随宿主关闭排空并释放。`workshopAutoPlaytest` 仅在真实浏览器驱动可用时声明能力；Electron 或已安装的本机无头 Chromium/Edge 使用独立会话，所有导航和资源只能访问当前实例 origin。试玩工具只在工坊挂入，结束或异常释放实例。截图仅由作者明确调用截图工具触发。

已启用视觉桥且模型明确不支持图片，或策略为 `always` 时，游玩图片先转为客观描述并附到本轮玩家消息，不再发送原图；视觉失败保留结构化错误，不偷偷丢图。原生视觉及未启用情况保持原契约。联网工具按当前场景和授权动态供应，结果与约束均留在动态消息，不改静态前缀。

前端仅增量扩展 `createV17ApiBridge`，三个设置并行加载；既有调用入口与返回字段保持可用。验收使用真实隔离 HTTP 宿主、SQLite/文件冷重启，以及 Mock 模型和视觉依赖；真实模型质量另需提供方证据。
