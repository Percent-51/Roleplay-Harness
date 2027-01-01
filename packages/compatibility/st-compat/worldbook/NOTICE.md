# SillyTavern 递归延迟档位

参考/复用自：SillyTavern contributors 的 `public/scripts/world-info.js:checkWorldInfo`（AGPL-3.0）。原 LICENSE 完整保存在同目录 `LICENSE.upstream`。

**2026-12-23 来源核对。** 用 GitHub 官方 tag 所指的提交逐文件比对。两份本地供件中的 `public/scripts/world-info.js`、`package.json`、`LICENSE` 分别与各自版本逐字节一致。此处登记的是核过的文件，不推断整个本地目录的来源或其他文件是否修改。

- 12 月 2 日及 4 日：[1.19.1 的 `checkWorldInfo`](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/public/scripts/world-info.js#L4709)，`82b64a45c34facbc98ff4b9f33c067d3ccab6a17`。递归档位准备、扫描限制、升档分别见 4754–4761、4860–4873、5129–5148。
- 12 月 6 日：[1.19.0 的 `WorldInfoBuffer` 与 `checkWorldInfo`](https://github.com/SillyTavern/SillyTavern/blob/7e8663cd9c184a550b37238218bdd32c6efc68e9/public/scripts/world-info.js)，`7e8663cd9c184a550b37238218bdd32c6efc68e9`。两版 `world-info.js` 相同，不能只凭这一个文件区分版本。
- 同日对照的 [1.20.1 发布版](https://github.com/SillyTavern/SillyTavern/blob/591f1ebe607ef8939317be695b4c6235b98ae4fc/public/scripts/world-info.js#L4975) 已改动角色筛选和同名 outlet 的顺序；不将其当作上述改造的原始来源。

随附的 [LICENSE.upstream](LICENSE.upstream) 与上述版本的 GNU AGPL v3 原文一致。

2026-12-02 修改：将原延迟档位去重排序、预置最低档、初始扫描抑制、递归档位门、普通递归停止后切下一档的算法接入本项目既有纯数据扫描循环。扩展字段与顶层别名沿现有字段读取方式处理；概率、竞争组、sticky、位置与消息组装继续复用原消费者，额外记录延迟抑制与生效档位。

2026-12-04 修改：按同一来源 `WorldInfoTimedEffects.checkDelayEffect` 的消息数门槛补齐 `delay`，按 `WorldInfoBuffer.getScore` 与 `filterByInclusionGroups` 的接口行为补齐关键词计分和多竞争组；未复制这些函数源码，复用本项目既有选择器、counter32 与提交时效。ST 默认会话递归只扫描成功 EJS 输出，原模板源码不作为递归关键词源。采用路径与既有许可登记仍为 `docs/third-party-licenses.md` 的共享世界书机制条目。

自写理由：本项目已有共享扫描器和可回放 seed/cursor 边界，整段搬入 ST 浏览器宿主会引入另一状态与随机边界；只改造其已存在的延迟档位算法。分发时保留原许可、此通知、对应修改源码与构建材料，并履行 AGPL-3.0 网络使用源码供给义务。

2026-12-06 修改：参考本仓 `analysis/multi-runtime-20261115/vendor/SillyTavern-1.19.0/public/scripts/world-info.js` 的 `WorldInfoBuffer.get`、`checkWorldInfo` 和角色书转换字段，补齐六个逐条目扫描源、可选比例/硬上限预算、`ignoreBudget` 及预算 trace。保持同步 tokenizer 边界与既有默认全量行为，预算拒绝不创建新时效；隐藏楼层从关键词窗口排除。该供件版本 1.19.0，权利人为 SillyTavern contributors，AGPL-3.0，完整原许可沿本目录 `LICENSE.upstream` 供应；没有复制浏览器宿主源码。

2027-01-01 修改：按上述 SillyTavern 1.19.0 的 `checkWorldInfo`（4914–4917、4946–4949）、`WorldInfoBuffer.matchKeys/getScore`（337–363、428–472）及 `filterGroupsByScoring`（5292–5319）区分激活时的宏替换与组内原词计分。复用本项目本轮扫描文本和关键词匹配器，保留提交、重放与随机游标边界，不移入浏览器宿主。

2027-01-01 补充：按同版 `WorldInfoBuffer.get`（279–327）的取材顺序，有效扫描深度为 0 时不拼接注入和递归缓冲。沿用本项目的逐深度缓存、空串匹配及来源记录，不复制浏览器代码。

2027-01-01 补充：按同版 `checkWorldInfo`（4797、5012、5047、5075、5097）和 `filterByInclusionGroups`（5406–5414、5431–5449）区分单次扫描的组内落选、整次请求的概率失败与已激活条目。复用本项目的递归循环和种子游标，不复制浏览器代码。

2027-01-01 补充：按 SillyTavern 1.19.0 `filterByInclusionGroups`（5391–5399、5431–5436）区分当轮候选的逗号拆组与此前已激活条目的整名比较。在 `seeded-selection.mjs` 的已有赢家和下轮重判两处应用同一条件，保留本项目的原位记录和抽样方式。

2027-01-01 补充：参考同版 `world-info.js` 的 `sortFn`（88）、`getSortedEntries`（4608–4617）及 `checkWorldInfo`（4993–5006、5079–5080、5135–5144），在 `index.mjs` 按每轮激活优先序拼接递归扫描正文和记录来源。沿用本地选择器、预算与最终插入规则。

2027-01-01 补充：按同版 `WorldInfoBuffer.get/addRecurse/addInject`（295–325、372–382）和 `checkWorldInfo`（4719–4726、5135–5146）区分注入条目与递归轮次的扫描边界。已核 SillyTavern 1.19.1 对应段相同；本项目仍自行组装提示并计算预算。

2027-01-01 补充：依据 SillyTavern 1.19.0 `world-info.js` 的 `filterGroupsByScoring`（5292–5328）和 `filterByInclusionGroups`（5418–5451）在同轮原候选上比较组内分数，再处理优先与权重。1.19.1 对应段相同。保留本项目按原位记录落选和回放抽样的实现。
