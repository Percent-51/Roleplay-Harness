# AT 体验升级交付证据

四项内核升级已完成，定向与全量回归通过。配置与使用合同见 [EXPERIENCE_UPGRADES.md](EXPERIENCE_UPGRADES.md)。桌面宿主与前端接线留给下一批。

## 已落地的行为

- `enginePreset`：`playerControlMode` strict 默认 / relaxed；`antiRepetitionLevel` off / mild 默认 / strong；`directorMode` off 默认 / subtle / active。`writingPreset` 支持原 writing-preset/v1 对象及有开关、顺序的自定义条目数组。新引擎配置首次调用前冻结到可选存档字段，同局、冷读和分叉保持；有正文旧局首次挂载静态偏好显式返回 ENGINE_PRESET_FROZEN，宿主应新开局。旧调用不传新配置保持原提示与行为。
- 四级世界书供给：原作者注入规则不变；显式开启热推后，完整原标题或作者显式专名精确命中给公开精简正文，最多2条/1500码点，按作者静态冷却；混合召回/预测线索给最多5张候选轻卡、消息JSON含说明不超过1800 UTF-8字节；原4个只读设定工具继续提供全文。
- `embeddingProvider` / `semanticRetriever` 为可选注入边界，世界书与历史共享本地 BM25、余弦与 RRF `1/(60+rank)`。历史仅从当前session/branch的有效原文检索，保留完整分页。未配置保持旧子串入口；能力失败显式词法回退，记录原错误。取消与修订过期仍保留原错误。
- 轻导演复用同一次异步后台结算，可选80–150字方向、1–3项原文依据、最多3个公开预测条目；方向无效不击穿正常状态结算，回执记录拒收原因；编辑、撤销、分叉与冷读已验证。dynamic-scene样文每轮本地匹配一段、最多350码点，仅进动态尾，固定样文和开场锚点仍冻结。

默认假设按派单采用：热推与导演默认关闭，动态样文需显式配置，语义能力需显式注入；未配置新能力维持既有默认。

## 实跑与证据层级

证据为源码、单测 Mock 与隔离引擎；未进行桌面合装、安装、实机或真实模型验收。所有模型/向量调用由本地 Mock 替代。

PowerShell，Node固定入口：

```powershell
$node = (Get-Command node -CommandType Application).Source
& $node --test --test-concurrency=1 tests/agent-tavern-runtime/experience-upgrades.test.mjs
$files = @(rg --files tests/prompt-cache -g '*.test.mjs')
& $node --test --test-concurrency=1 @files
$files = @(rg --files tests/agent-tavern-runtime -g '*.test.mjs')
& $node --test --test-concurrency=1 @files
```

| 检查 | 通过 | 失败 | 证据位置（仓库相对路径） |
| --- | ---: | ---: | --- |
| 新增专项最终结果 | 19 | 0 | tests/agent-tavern-runtime/.work/experience-special-79915512-467c-487d-8b0b-4dbace3d653a.log |
| prompt-cache全部 | 21 | 0 | tests/agent-tavern-runtime/.work/experience-prompt-cache-5960d8e0-e386-4844-b707-bf01f6260503.log |
| AT全量串行，127测试文件 | 939 | 0 | tests/agent-tavern-runtime/.work/experience-full-at-1ef5a59d-36ce-4187-a0e5-8a6c31a359df.log |

AT全量包含当时的16项专项；其后只追加独立复审指出的3个回归断言，最终专项19/19通过。源码行为未在全量后改变。独立只读复审无剩余关键问题。

增强场景两轮请求分别124152/124341 UTF-8字节，公共前缀121938字节，占较长请求98.067411%；静态首消息、静态字节计量与工具声明跨轮完全一致。原prompt-cache候选/阻尼样本公共前缀98.144316%，黄金断言通过。

**全量测试输出边界异常**：旧测试夹具自行在 `<RPH_STORAGE_ROOT>/test-runs/` 的固定目录下生成新回放子目录；日志第54、58、85、108、128、316、456、737、881、910、965、987行列出路径。该副作用超出了本单的输出边界；未清理这些目录。下一次全量前，负责测试夹具的窗口需把输出重定向到允许目录或明确获得该输出授权。

## 本次改动文件

运行时目录 `packages/agent-tavern-runtime/`：

- 新增 `engine-preset.mjs`、`hybrid-retrieval.mjs`、`EXPERIENCE_UPGRADES.md`、本证据文件。
- 修改 `engine.mjs`、`store.mjs`、`pack.mjs`、`index.mjs`。
- 修改 `setting-candidates.mjs`、`history-search-tool.mjs`、`narrative-damper.mjs`、`style-recall.mjs`。
- 修改 `turn-direction.mjs`、`settlement-request.mjs`、`settlement-output-schema.mjs`。
- 新增 `tests/agent-tavern-runtime/experience-upgrades.test.mjs`。

参考/复用自：本仓库 `packages/writing-presets/specification.mjs`、`packages/memory-service/v2/embeddings.mjs`（沿项目许可）；自写理由：复用预设验证与向量归一化，AT需要冻结偏好接头及不受24条上限影响的历史分页。

参考/复用自：NextTavern contributors:`src/memory/memory-retrieval.ts`（GPL-3.0-only）；自写理由：仅参考RRF与来源过滤组织，复用本项目数据边界，没有复制上游源码。

参考/复用自：flizzywine / dsh-tavern contributors:`tavern-plugin/lib/domain/worldbook-recall.js`、`style-reference-request.js`及既有导演参考（AGPL-3.0）；自写理由：沿用已有召回/样文分层，新增AT本地选择、原文来源与存档接头。供主窗口统一登记来源。

## 下一批宿主接线

- `rph-0.2-engine-config-service.mjs` 保存 `enginePreset.{playerControlMode,antiRepetitionLevel,directorMode,writingPreset}`、`hotPush.{enabled,maxEntries,maxChars}`、`styleRecall`；静态偏好在新局生效，旧局提示新开局。
- `rph-0.2-agent-tavern-host.mjs` 创建引擎时传上述字段与可选 `embeddingProvider` / `semanticRetriever`；向量提供者不写入存档，配置变更不修改现有存档的冻结偏好。
- 前端侧栏展示 `settingRecallTrace.mode/fallbackReason/items[*].source`、`styleRecallTrace.selectedId/chars`、后台回执 `directorTrace.mode/status/reason`；方向及来源取最新已结算楼层，撤销调用既有 `store.dismissTurnDirection`。
- 语义工具回执消费 `mode/fallbackReason` 与原有分页字段；热推来源用 `hotPushLoreIds` / trace，与作者确定性 `settingInjectionTrace` 分开呈现。

完成条件：宿主传参、配置持久化与回执展示接通后，再做合装及真实模型连续游玩验收。
