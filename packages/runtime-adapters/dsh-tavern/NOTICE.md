# 第三方来源与许可

本适配器管理独立运行的 **DSH Tavern**：

- 官方来源：https://github.com/flizzywine/dsh-tavern
- 固定来源提交：`c8f31d62689092646517cb05955101e0bad2fb69`
- 源包版本：`3.3.0`
- 上游许可：GNU Affero General Public License version 3，完整原文见 `LICENSE.upstream`。
- 独立 CLI 固定宿主：`@deepseek-ai/dsh@0.2.1-rc.2`，由上游 `config/cli-runtime/package-lock.json` 固定依赖图。

上游归档、运行物和依赖保存在 `analysis/multi-runtime-20261115/dsh-tavern/distribution/`。保留源码和原许可证；不把独立运行物改称自研模板或转换后的作品。新增接入层使用原生 API 与公开客户端模块，不改变人物卡格式、Agent 工作方式或原生存档含义。

本批未发布或分发应用；发布时主控仍须带上实际随包第三方组件的许可与可获取源码说明，不以本文替代组件清单。
