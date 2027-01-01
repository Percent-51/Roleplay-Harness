# 第三方复用：DSH Tavern 世界书排序与 token 估算

- 作者/来源：flizzywine 与 dsh-tavern contributors，https://github.com/flizzywine/dsh-tavern。
- 固定提交：`c8f31d62689092646517cb05955101e0bad2fb69`，上游版本 3.3.0。
- 原文件：`tavern-plugin/lib/domain/worldbook-activation.js`。
- 采用文件：`dsh-worldbook-budget.mjs`；`priorityOrder` 和 `estimateWorldBookTokens` 直接移植。
- 2026-12-02 修改：删除从旧 `activateWorldBook` 提取的 `admitWorldbook` 预算准入循环，不再裁剪作者命中条目；保留排序与估算供注入、模型窗口检查和输出端口使用。关键词、概率、竞争组和位置仍委托现有 st-compat。
- 许可：GNU Affero General Public License version 3。完整许可随本目录 `LICENSE.upstream` 保存；衍生模块保留 AGPL-3.0，发行消费者需把本项加入实际组件及可获取源码清单。本任务没有发布或部署。

参考/复用自：dsh-tavern:`tavern-plugin/lib/domain/worldbook-activation.js`（许可 AGPL-3.0）；自写理由：完整请求窗口检查属于本项目模型边界，复用上游估算，不再使用条目准入循环。

## 2026-12-03 游玩 Skill 加载链

`../play-skill-tools.mjs` 与 `../../agent-skills/catalog.mjs` 改造 dsh-tavern 固定提交 `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0` 的 `tavern-plugin/lib/tools/skills.js:modelSkill/registerSkillTools` 与 `domain/play-skill-context.js:catalogFor`：保留名称和描述短目录、宿主角色筛选、load/read_reference 接口，使用本项目既有 revision fence 和模型工具循环，不搬入 DSH 原生 Skill 服务或固定窗口／轮数策略。权利人为 flizzywine 与 dsh-tavern contributors，AGPL-3.0；完整原许可沿本目录 `LICENSE.upstream` 供应，衍生源码和构建材料继续履行 AGPL 网络源码供给义务。四份游玩入口及分册是本项目新编的 RP 教程。
