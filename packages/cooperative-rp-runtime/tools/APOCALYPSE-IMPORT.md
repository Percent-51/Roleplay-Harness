# 把《末日边缘》的内容装成 Living-World 作品

运行 `node packages/cooperative-rp-runtime/tools/import-apocalypse-work.mjs --report-dir <RPH_STORAGE_ROOT>/test-runs/apocalypse-work-import-20261128` 后，原作品目录新增 `apocalypse-edge.json`，同目录 `catalog.json` 追加一项。CLI 的 `list` 与现有作品选择入口直接消费该文件。

## 单向装配合同

- `--source` 默认 `../末日边缘/game`，只读取 `content/student-opening.json`。此正式派生内容包含 47 个来源声明；本工具不再读取这 47 份原文，也不运行原工程模块或读取存档。
- 输入 version 29 按现有 `validateWork` 输出，work 只使用已有字段。原文开场逐字保留在 `initial.playerOpening`，共享 `initial.summary` 只取在场可观察的三条开场基线；玩家前世记忆不发给同场人物。
- 固定人物 `[基线]/[初始]` 档案、欲望与恐惧保留；每人资料仅本人 `knownBy`，读者不可见。身份、知情边界在本人 profile 中明确，不自动建立未知人物的位置或关系。`home` 是住所，不冒充当前位置。
- 钱按元→分转换，正式电子支付与可用手机状态沿原声明；完整的普通销售规则映射库存、价格、耗时、期限。初始随身手机数量、骑车能力、研究物资许可等不硬塞入购买账。HUD 明示初始随身数量与未接玩法为“未建模”。
- 目录条目原有字节保留，仅在数组末尾追加；同 ID 同内容可重复运行，不重复追加。同 ID 异内容、并发改变的目录或已有异内容输出拒绝覆盖。工具不改变我们的 schema、模板或任何引擎文件。
- 同一输入字节产生相同 work/COVERAGE/manifest 字节，不加入时钟、绝对输入路径或随机 ID。报告记录真正读取的输入文件及 SHA-256；源包内的历史来源 hash 单独标为来源声明，不冒充本次实读核验。

## 使用

```powershell
node packages/cooperative-rp-runtime/tools/import-apocalypse-work.mjs --source ../末日边缘/game --report-dir ../apocalypse-work-import-20261128
node packages/cooperative-rp-runtime/cli.mjs list
```

导出的 `assembleApocalypseBundle` 为纯装配函数，`importApocalypseWork` 为正式读源、校验、落盘入口。`COVERAGE.md` 和 `INPUT-MANIFEST.json` 位于报告目录。缺字段或版本不支持抛结构化错误，不静默填补。
