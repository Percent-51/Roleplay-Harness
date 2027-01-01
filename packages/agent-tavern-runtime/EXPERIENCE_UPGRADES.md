# AT 偏好、召回与轻导演

创建引擎时传入 `enginePreset`，本局首次主笔调用前将其冻结为可选存档字段；冷读、编辑、撤销与分叉沿用该快照。已有局未传新配置时保持原请求与 `agent-tavern-save/v1`，不增加默认提示。已有正文的旧局首次挂载静态偏好会返回 `ENGINE_PRESET_FROZEN`；宿主应保留原局并新开一局使用新偏好。

```js
createAgentTavernEngine({ store, writer, settle,
  enginePreset: {
    playerControlMode: 'relaxed', // strict 默认沿用现有玩家控制边界
    antiRepetitionLevel: 'strong', // off / mild 默认 / strong
    directorMode: 'subtle', // off 默认 / subtle / active
    writingPreset: [
      { enabled: true, text: '对白简洁，情绪通过动作呈现。' },
      { enabled: false, text: '停用的风格条目。' },
    ], // 也接受 writing-preset/v1 对象；按数组顺序装配
  },
  hotPush: { enabled: true, maxEntries: 2, maxChars: 1500 },
  embeddingProvider, // 可选 memory-service/v2/embeddings.mjs 的 { embed(texts,{signal}) }
});
```

主笔硬底线保留作者显式协议、当前权威状态与真实工具回执。写作纪律由偏好模块输出到冻结前缀；默认模块输出原有文字、顺序。`strict` 沿用原玩家输入与选择边界；`relaxed` 允许适度推进日常动作，重要选择与玩家对白仍留给玩家。既有 `writingPresets` 服务及 `buildWriterRequest` 的 `writingPreset` 对象调用入口保持原合同；引擎新的直接配置在局内冻结。

## 桌面配置与宿主契约

桌面配置服务继续保存 `rph-engine-config@0.2`，旧 `atTuning` 四字段文件读回时补齐新增默认值，不要求迁移；原四字段缺失仍按损坏文件拒收。`readAtTuning()` 返回 `{revision,tuning}`，`saveAtTuning({tuning,expectedRevision})` 支持部分更新，嵌套对象按字段合并；`read()` 返回 `atTuning`。所有返回值为深拷贝，未知字段、非法枚举和越界输入拒收。

新增默认值为 `playerControlMode:'strict'`、`antiRepetitionLevel:'mild'`、`directorMode:'off'`、`hotPush:{enabled:false,maxEntries:2,maxChars:1500}`、`styleRecall:{enabled:false,mode:'dynamic-scene'}`、`semanticRetrieval:{enabled:false}`、`stylePresetItems:[]`。热推条数为 1–2，字数为 1–1500；样文模式为 `fixed`、`opening` 或 `dynamic-scene`；风格条目为 `{enabled:boolean,text:string}`，text 必须非空。

`createAgentTavernHost02` 接受可选 `engineConfigFor(scope)`，返回配置服务 `read()` 的结果或 `undefined`；未提供时仅在全局文件存在时读取该服务。配置在每次主笔生成开始、前次结算完成后读取一次。引擎的可选 `sessionOptionsFor(session)` 接收当前会话深拷贝，提供该次生成的偏好与召回参数；新局首轮冻结静态 `enginePreset`，已提交旧局保留存档偏好，未记录偏好的旧局沿用原默认，不挂载全局静态偏好。冷读不修改偏好。

未冻结旧局的请求显式采用兼容默认，避免回退到作品后来新增的偏好；重生首楼时也按操作前的存档判定旧局，不把回滚后临时空历史当作新局。该判定仅在本次会话配置接线中使用，直接调用引擎挂载新静态偏好的原 `ENGINE_PRESET_FROZEN` 合同不变。

`stylePresetItems` 作为冻结偏好的顺序风格条，与既有 `writingPresets` 同时装配。激活通用预设的篇幅、段数和文风约束优先，自定义风格条补充未冲突的要求；原有会话选择、玩家默认与作品选择优先级不变。样文开关关闭时不覆盖作品配置；开启时，`dynamic-scene` 使用作品 `snippets`，`fixed` 使用作品 `reference`，`opening` 使用本局开场。作品未提供所需样文时不注入，并在诊断中明确 `available:false` 与原因。

`staticLoreCooldownTurns` 接入请求的 `settingInjection`，不改作品原文件；`autoCompactionThreshold` 接入 `historyCompaction.thresholdRatio`，`defaultMaxOutputTokens` 接入主笔输出预留。`toolResultPruning` 仍是待消费配置：当前核心仅有固定 200 字工具折叠，没有 off/balanced/aggressive 档位，本次不重新定义这些枚举。

`embeddingProvider` / `semanticRetriever` 由 bootstrap 透传宿主，仅当 `semanticRetrieval.enabled` 时进入引擎请求，不进入配置或存档。没有提供者时采用词法检索并在诊断中标明缺失依赖；提供者失败沿用核心词法回退及原 `fallbackReason`。

宿主只读 `readDiagnostics({workId,sessionId,scope?})` 返回 `{scope,revision,turnId,enginePreset,settingRecallTrace?,hotPushLoreIds,styleRecallTrace?,directorTrace?,turnDirection?,predictedLoreIds}`，目前仅在 AT host 内部 API 可调用。负责人须将它接入既有受认证读通道后，前端窗口才能消费；本次不改 HTTP 路由白名单，也不向 `agentTavern` 投影追加字段。现有网关只保留 scope、revision、outline、suggestedActions，不能从该投影消费新增 trace。每轮召回 trace 随正文回执保存，冷读一致；方向来自最新已结算楼层。撤销、编辑或关闭方向后按当前楼层读取。拒绝方向用 `action({workId,sessionId,scope?,actionId:'dismissTurnDirection',payload:{turnId,expectedRevision},requestId?})`，操作前等待结算，并校验当前保存头及末楼身份。

### C083 50 轮产物的实际失败分类

只读 `<RPH_STORAGE_ROOT>/test-runs/bench-8cards-50turns-st-vs-at-anzhiyu-20261206/cards/C083-AT.json`：`stateKeys:0`、`completedTurns:50`、`settlementOk:46`、`settlementFail:4`、`coldOk:true`。失败是第 2 轮 `STATE_DELTA_REJECTED`，第 11 轮 `OPTION_CATALOG_INVALID`，第 23、25 轮 `MODEL_EMPTY_RESPONSE`，并非四轮同类状态拒收。所有四轮正文均 `ok:true`，不能将正文交付等同于结算成功。

该 JSON 的 `turns` 只记录汇总状态/码和生成统计，不含原提案、拒收字段、`candidatePaths`、修正调用或纠偏 trace；其中 `calls` 无角色细分，无法推算纠偏次数。`settlementCorrectionFailure` 在 `pack.stateSchema` 无根键时不启动纠偏，既有 `settlement-correction.test.mjs` 的“无schema错误键”直接验证一次调用与整笔拒收。这与产物 `stateKeys:0` 相符，但不足以确认真实运行所用 pack、重试配置或第 2 轮具体字段。无法归属任何声明根的更新不能靠删除字段或放宽校验救回，本次保留结算安全边界。负责人若需精确到失败点，应提供第 2 轮实际 pack、原结算提案与失败/纠偏 trace 的只读授权。

### 本次接线验证

Node 为 `node`，PowerShell 展开测试文件列表：

```powershell
if (!$env:RPH_STORAGE_ROOT) { $env:RPH_STORAGE_ROOT = Join-Path $HOME RPH-Storage }
$env:RPH02_TEST_ROOT = "$env:RPH_STORAGE_ROOT/test-scratch/at-host-wiring-" + [guid]::NewGuid()
$tests = @(
  'tests/desktop-product/rph-0.2-at-host-wiring.test.mjs',
  'tests/desktop-product/rph-0.2-engine-config.test.mjs',
  'tests/agent-tavern-runtime/session-options-wiring.test.mjs',
  'tests/agent-tavern-runtime/experience-upgrades.test.mjs',
  'tests/agent-tavern-runtime/settlement-correction.test.mjs',
  'tests/agent-tavern-runtime/settlement-honesty.test.mjs'
)
$tests += @(Get-ChildItem -LiteralPath 'tests/prompt-cache' -Filter '*.test.mjs' | ForEach-Object FullName)
$tests += @(Get-ChildItem -LiteralPath 'tests/desktop-product' -File |
  Where-Object { $_.Name -like '*agent-tavern*.test.mjs' -or $_.Name -like 'rph-0.2-gateway*.test.mjs' } |
  ForEach-Object FullName)
node --test --test-concurrency=1 @tests
```

完整回归 96 通过、0 失败、0 跳过，原始输出为 `tests/desktop-product/rph-0.2-at-host-wiring-final-20261206.log`；随后补齐旧局首楼重生保护，相关引擎与宿主 28 通过、0 失败、0 跳过，输出为 `tests/desktop-product/rph-0.2-at-host-wiring-old-session-final-20261206.log`。两份网关测试新增 `RPH02_TEST_ROOT` 可选路径，使本次测试使用独立 `test-scratch` 数据根，不写基准产物目录。证据为单测 Mock、隔离引擎和真实本地 HTTP 合装/独立进程冷读；本次接线尚未在已安装客户端或真实模型连续游玩中复验。

## 世界书四级供给

1. 作者关键词、常驻与递归仍由原注入器控制。
2. `hotPush.enabled` 默认关闭。完整原标题或作者显式 `properNames` 精确命中时，未注入的公开条目可在尾部给精简正文；最多两条、合计最多1500 Unicode码点，沿 `staticLoreCooldownTurns`（默认10轮）冷却。不得借推送激活作者条件。
3. 配置检索能力或热推后，未注入候选用 `id/title/excerpt` 轻卡给主笔决定是否读全文，最多五张，JSON总计不超过1800 UTF-8字节。导演预测仅提高候选可见性，不热推或激活规则。
4. 原四个只读设定工具继续提供全文与冷门探索。

`semanticRetriever` 可替代 `embeddingProvider`：`retrieve({query,documents:[{id,text}],scope:{sessionId,branchId},signal})` 返回 `{id,score}` 数组（正相似度）。结果按相似度排序并严格限制到传入候选ID。向量提供者每批最多24段，复用项目 `normalizeEmbedding`；AT 按项目原有余弦相似度与 RRF 算法完整排序，不使用记忆服务的24条结果上限，以保留历史分页。融合每条线贡献 `1/(60+rank)`。历史仅使用当前 session/branch 的当前有效原文，旧修订与待提交输入不参与。无能力保持原子串历史检索；有能力失败返回 BM25 词法结果和原错误 `fallbackReason`。取消与过期生成仍按原错误终止。

## 下一轮动态材料

`directorMode` 非 off 时在同一次后台结算请求附加可选 `turnDirection`，可省略或为 null，有内容时不超过 150 码点且不可全为空白，`sources` 引用本轮原文连续片段或可读世界书原段落；最多三个公开 `predictedLoreIds`。固定目录按开场可见顺序最多 64 项、8 KiB；当轮原文另按实际注入 ID 从公开索引选取，最多检查 64 项，交付至多 16 个完整段落、8 KiB。目录省略不撤销旧档来源，仍按版本、开场与可见性核验。建议不拥有状态或玩家决策。建议无效时保留有效结算，并在 `directorTrace` 记录拒收理由。保存、冷读后下一轮只消费最新已结算方向；撤销与输入/正文编辑清除方向与预测。

```js
pack.styleRecall = { enabled: true, mode: 'dynamic-scene', snippets: [
  { id: 'rain', tags: ['雨夜', '渡口'], text: '雨打湿了窗沿。她把灯挪近些，才开口。' },
] };
```

动态样文可由引擎 `styleRecall` 参数覆盖作品样文库；每轮本地 BM25/标签选最多一段、350码点以内，只参照文字风格，不移植人物事件。固定 `reference` 与 `source:'opening'` 仍进静态前缀。

宿主读取 `settingRecallTrace`（mode/fallbackReason、hot-push/candidate来源）、`hotPushLoreIds`、`styleRecallTrace` 与存档 `directorTrace`。新字段均可选；这些尾部材料不进入静态前缀，也不新增前台模型调用。

参考/复用自：本仓库 `packages/writing-presets/specification.mjs`、`packages/memory-service/v2/embeddings.mjs`；NextTavern `src/memory/memory-retrieval.ts`（GPL-3.0-only）RRF算法组织；dsh-tavern `tavern-plugin/lib/domain/worldbook-recall.js`、`style-reference-request.js`（AGPL-3.0）供给分层。新增接头与本地BM25为项目实现，不复制上游源码。
