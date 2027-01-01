# 统一记忆：剧情归档与个人偏好

剧情记忆继续使用 `openMemoryService(...).openArchive(...)` 的同一 SQLite 连接与五维作用域。工坊习惯、文风偏好和常用约定由 `createPersonalMemoryService({ dataRoot })` 管理，存放于 `<dataRoot>/personal-memory/`，不进入剧情归档表。

## 中文检索：整词优先，保留专名的连续字匹配

`tokenizeCjkNgrams(text)` 对连续汉字生成双字、三字词元，对其他语言的字母和数字按词切分。`rankCjkBm25(documents, query, options)` 返回带正分 `score` 的相关文档，支持 `k1`、`b`、`titleWeight` 与 `limit`。`computeTextSimilarity(a, b)` 使用规范化词元集合的 Jaccard 相似度。

归档的本地检索将 BM25 与原 `anchor-index` 名次通过 `fuseMemoryRanks` 融合；可选向量继续通过原融合入口参与。已有查询角色、私有知情名单、屏蔽、世次、房间、有效来源与预算约束先过滤再排名。现场块只重排已授权的候选，不把旧状态重新当作当前地点或人物状态。

在支持中文 ICU 的环境中，`han-icu-ngram-v3` 使用 `Intl.Segmenter('zh-CN', { granularity: 'word' })` 标识汉字词边界。锚点保留双字，分域 BM25 保留双／三字；查询和原文都切为整词时加权。显式单字查询只扩到分词后独立成词的字，不把长问句拆成任意单字；常见虚词不扩召。分词器不可用时由版本键明确标识原 `han-bigram-word-v2` 路径。公开 n-gram 函数、相似度和去重口径不变。分词边界可能歧义；没有共同词元的同义改述仍需上下文或语义检索。

原始字串的 BM25 权重为 1；独立词通道另计 2 倍，疑问句中含常见虚词的片段降到 0.25 倍。连续的两个单字切片仅在外侧有词或虚词边界、或两字独占汉字段时补一对；单字在连续碎片中须有相邻词或虚词支持。三字符以上、含汉字且连续的完整查询命中时，该域得分乘 3，混排标识符保留非汉字侧词界。各域长度仍按旧词元统计。

倒排表是当前授权视图的内存派生数据。打开旧 SQLite 档后首次本地查询从当前有效行构建，无需迁移或改写正文；追加沿用增量视图，修订、撤权、跨连接变化仍按版本及访问范围失效。单词高频分桶须与同窗口完整排序等价。追加视图可按稳定行序存放词频，只在本次授权窗口内解释位置；子集查询仍须重算可见词频，不与可替换文档的排序器混用。校勘按原始来源检查依赖，仅需叠加层中的合并来源和人工保留标记，不再物化第二份全文。

## 重复归纳保留原证据

玩家 `create(input, { dedupMode })` 默认 `off`，可以显式选择 `merge` 或 `skip`。自动滑窗归纳默认 `merge`，原始来源同步 `sync` 默认保留各条真实来源，也可以显式传入去重选项。默认相似度阈值为 `0.85`。

仅同作用域、同分类、同世次、相同知情名单及房间／人物／现场标签的正常条目参与去重，已屏蔽条目不参与。合并保留较完整文本；非包含关系的不同文本完整并置。被替代副本屏蔽而不删除，旧条目、玩家覆盖和新来源快照保存于同库整理记录；返回 `deduplicated: true`、`mergedIntoId` 和 `deduplicationId`。更新时间与来源时间分别保留，不能把整理时间当作剧情发生时间。

自动整理仍标记为 AI 内容，不冒充玩家编辑。提供 `validSourceIds` 的宿主只有在合并依赖的所有来源仍有效时才能召回聚合；任一依赖撤权即停止发布该聚合，原证据仍供玩家审阅和撤销整理。玩家明确编辑后才按既有玩家覆盖语义处理。

原消息同 ID 修订时，尚未被玩家另行改动的自动聚合在原 SQLite 写事务内还原，再保存新来源；还原前快照与作废整理记录保留，不能用自动覆盖冻结旧来源文本。

原生来源同步以宿主绑定的五维范围为准。`sync` / `ingestSources` 提供 `ref` 时须完整匹配；来源另带作品、存档或分支等范围字段时也必须一致。一个来源越界即拒绝整批。不同开局用不同存档 ID；试玩、外部迁移预览与未确认的摘要建议不能作为正式档的已保存来源。回归见 `tests/memory-service/wave3b-lifecycle.test.mjs`。

`deduplicateArchive({ dedupMode, similarityThreshold })` 显式整理当前可编辑范围，`listDeduplications()` 审阅记录，`undoDeduplication(id)` 恢复该次整理前的完整快照。整理后若有新编辑，撤销返回 `MEMORY_ARCHIVE_DEDUP_CHANGED`，先审阅快照再决定保留哪版，不能覆盖新版；撤销也留下记录，不硬删证据。

## 个人偏好可以本地审阅和恢复

服务提供 `list({ category, query })`、`create({ category, title, text, tags, source })`、`update(id, patch)`、`remove(id)`、`listTrash()` 和 `restoreFromTrash(trashId)`。分类包括 `writing-preference`、`workshop-habit`、`rule-note`、`custom`。

每次修改、删除或恢复覆盖已有条目前，先原子落盘 `.trash/<timestamp>-<id>.json` 完整旧快照；备份失败则不执行变更，保留原始错误。返回的 `trashId` 可供本地审阅与恢复。服务只读写自己的个人记忆目录，不修改项目规则、角色卡或剧情数据库。

`assemblePersonalMemoryBlock({ scene, query, maxEntries, maxChars })` 返回动态参考块及选中的条目，按场景和 BM25 相关性选择，整个块包含标题与标记都计入字符预算。宿主在新会话需要时调用，不把此块加入静态世界前缀。具体场景映射和返回字段见 `personal/README.md`。

`curate({ maxEntries, similarityThreshold, apply })` 默认干跑，返回可审阅提案。确认 `apply: true` 才合并安全的同分类重复项，并先备份所有被替换条目；明显冲突只列为审阅项，不自动选边。非包含关系的文本完整保留。

## 参考与验证

参考机制：dsh-tavern 的 `tavern-plugin/lib/domain/bm25.js`（GNU AGPL v3），本包复用自己的 `v2/embeddings.mjs:fuseMemoryRanks`。中文无原生分词依赖、归档可撤销整理与个人记忆文件备份均按本包边界实现；未复制社区代码。`dsh-ltm` / `dsh-plastic-memory` 是任务给定的机制方向，当前未取得其原码及许可，不把它们列为已采用代码。

离线验收入口：`tests/memory-service/unified-memory-endgame.test.mjs` 及本包原有核心测试。显式档案供源包含打分模块、个人记忆入口、人物名录与归档排序器，共 24 件，原 14 件 v2 引擎供源不变。旧检索优化的 19,795 B 历史基线继续验证原 `search` 方法完整正逆差额与全部行为，不再要求现行入口全文等于尚无档案导出的历史入口。真实模型、安装和宿主接线由后续消费方另行验证。
