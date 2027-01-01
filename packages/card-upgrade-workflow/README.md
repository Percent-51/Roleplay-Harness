# 工坊 AI 一键重构 / 升维老酒馆卡（`packages/card-upgrade-workflow`）

> 明确声明：**老 SillyTavern 角色卡在 ST / AT 引擎中仍支持零转换直玩**，本包绝非兼容门槛，而是供创作者自愿使用的工坊重构与升维工作流。

## 导出接口
- 选卡页调用 `recommendDirectPlay(rawCard)`，只读返回 `{runtimeId:'sillytavern'|'agent-tavern',reason,compatibility,features,preview}`，使用正式游玩宿主的引擎标识。启用的交互面板、脚本或动态变量协议优先 ST；普通设定与世界书长局优先 AT。仅作建议，玩家可切换，不执行脚本、不改变原卡或工坊的 `recommendation`。 预览字段与计数见[导入预检契约](../desktop-product/docs/rph-0.2-api.md)。
- `analyzeStCard(rawCard)`：0 模型体检老 ST 卡结构（Token 体积、MVU/脚本杂码、重复世界书、无关键词死条目、可托管数值状态线索与升级建议）。
- `upgradeStCardToAt(rawCard, { runModel?, preserveOriginalLore? })`：ST → Agent-Tavern 原生瘦身提质（去杂码、世界书去重补词、可选 AI 精炼与优雅回退）。
- `upgradeStCardToLw(rawCard, { runModel?, workId? })`：ST → Living-World `lw-work/v1` 升维拆解（生成标准作品包并直接通过本仓真实 `compileLwWork` + `lintLwWork` 校验）。

参考/复用自：本仓库 `packages/cooperative-rp-runtime/work-package/{schema,linter,starter-template.lw-work.json}`（沿用本工程许可）；自写理由：索引各方均无面向 Living-World `lw-work/v1` 升维拆解与 AT 原生瘦身的现成工作流实现。

## 确认后另建

`previewCardUpgrade(rawCard, {target, workId, groups?, sdkVersion?})` 不写盘、不运行卡内脚本、不调用模型。`agent-tavern` 使用真实原卡导入器，按作者选择核对 `formulas`、`owners`、`workshopTriggers`、`joinRanges`，默认不启用；原有 `upgradeStCardToAt` 仍是另选的清洗版。`living-world` 默认生成独立 v1 作品；`sdkVersion:2` 明确选择生成工坊舞台文件，不移植原脚本。报告分列保留、改写和无法自动转换的内容。

LW 直接显示 `playerOpening`，没有 ST 的玩家名展开步骤。升维时把主开场、备选开场和旧侧栏选作开场的可读正文中独立的 `{{user}}` 转成第二人称“你”，再生成开场摘要和工坊导语。保留代码示例、转义写法及其他宏，不求值嵌套表达式。原卡、人物档案、幕后设定与触发键不做全局替换；脚本和注释仍按原有纯文本提取规则剔除。

宿主保留预览对象，作者确认后以当前原卡调用 `confirmCardUpgrade(preview, {confirmed:true, currentCard, root})`。`root` 是宿主控制的现有作品父目录，不能由卡片提供。预览仅在当前进程有效；来源变动、预览被改、重复采用、目标已存在均拒绝。每件新作独占一个新目录，AT 读 `pack.json`，LW 读 `work.json`。若发生 I/O 失败，先检查未完成目录再处理，不覆盖重试。桌面已签名的规则采用流程仍走原宿主权限和修订检查，不能把此本地接口当作客户端写盘授权。
