# 记录一次模型调用，再读取上下文看板

此包在 Node.js 24 中独立运行。网关在收到模型的真实 `usage` 后调用 `recordTurnUsage`，桌面端和移动端读取返回的 JSON；SQLite 保存配置、调用明细和事件。

```js
import { createContextInsightService } from './index.mjs';

const insight = createContextInsightService({
  dataRoot: './local-data',
  modelWindows: { 'my-model': 65536, '*': 32768 },
});
const scope = {
  runtimeId: 'desktop', workId: 'story', sessionId: 'session-1',
  branchId: 'main', scene: 'at',
};
insight.recordTurnUsage({
  scope, modelId: 'my-model', contextWindow: 65536,
  usage: {
    prompt_tokens: 1000, completion_tokens: 80,
    prompt_tokens_details: { cached_tokens: 800 },
  },
  latencyMs: 1200,
  context: {
    staticPrefixTokens: 600, memoryRecallTokens: 100, hotPushTokens: 100,
    directorStyleTokens: 50, recentTurnsTokens: 150, prefixStable: true,
  },
  events: [{ type: 'recall', detail: '召回上一场景', at: Date.now() }],
});
console.log(insight.readSessionInsight(scope));
insight.close();
```

## 创建服务和保存设置

- `createContextInsightService({ dataRoot?, filename?, modelWindows?, now? })` 返回同步 API：`recordTurnUsage`、`readSettings`、`saveSettings`、`readSessionInsight`、`readSevenDaySummary`、`close`。
- 提供 `dataRoot` 时数据库为其下的 `context-insight-plugin/insight.sqlite`；`filename` 可直接指定数据库。两者都不提供时使用内存数据库。`now` 是返回毫秒时间戳的可注入时钟。
- `readSettings()` 返回 `{ enabled, showCachePill, showContextRing, warnPct, retainDays }`，默认分别为 `true, true, true, 80, 30`。
- `saveSettings(patch)` 原子合并并返回完整设置。前三项为布尔值，`warnPct` 为 `50..95` 的有限数值，`retainDays` 为正整数。非法字段或值拒绝整次写入。关闭并重新打开同一路径后配置保留。
- `enabled: false` 时 `recordTurnUsage` 校验输入后返回 `null`，不新增调用。开启即提供完整缓存与上下文监控；`showCachePill / showContextRing` 保留协议字段，但读取与保存结果均为 `true`，旧单独展示开关不再限制功能。
- 保留期在成功写入配置或调用时执行，以服务时钟为准删除早于 `retainDays` 的调用；补录超过保留期的调用也不会留在看板中。数据库和保留期应由网关统一管理。

## 每条记录是一条真实调用

`recordTurnUsage(entry)` 的必填字段是 `scope`、`modelId`、`latencyMs`，以及一组真实 Token 数值。`scope` 的五个字段全部必填，四个 ID 为非空字符串，`scene` 为 `st | at | lw | workshop`。

- Token 可以直接传 `{ promptTokens, cachedTokens, completionTokens }`，也可以传 `usage`。两种形式不能混用。
- OpenAI 使用 `prompt_tokens`、`completion_tokens`、`prompt_tokens_details.cached_tokens`；Responses 的 `input_tokens`、`output_tokens`、`input_tokens_details.cached_tokens` 也支持。
- Anthropic 的 `input_tokens` 不包含读取和创建，归一化输入总量加上已报的 `cache_read_input_tokens` 和 `cache_creation_input_tokens`；缓存命中只计读取。缺少输入或输出计数时拒绝记录。输入、输出有值但没报读取时仍计入用量和上下文，`cachedTokens` 与 `cacheHitRate` 均为 `null`，不触发命中率骤降。明确报告 0 才是实测未命中。
- 直接传计数时，用 `cachedTokens: null` 表示未报。若传供应商原始 `usage`，对应字段缺省即为未报。只需旧式数值归一化的调用方仍可用 `parseUsage(usage)`；要保留缺报用 `parseUsage(usage, { preserveMissingCache: true })`。不要用已补零的历史汇总反推某笔用量。
- `contextWindow` 可显式传正整数。省略或传 `null` 时查 `modelWindows[modelId]`，再查 `modelWindows['*']`，并返回 `windowEstimated: true`。默认表只有 `'*': 32768`，是可替换的估计值，网关应优先传模型实际窗口。
- `role` 在 `lw` 场景必填，为 `host | arbiter | actor | narrator | chronicler | assist`；其他场景不传。演员用 `actor`，原有 `assist` 记录保留为辅助，不追溯猜测演员身份。
- `recordedAt` 可指定调用完成的毫秒时间戳，默认服务时钟。返回的 `id` 是数据库调用标识。
- `segments` 为分块数组，每项 `{ id, label?, tokens?, chars? }`；至少提供 Token 或字符计数。字符数不会被换算成真实 Token。分块 Token 总和不可超过输入总量；差额显示为 `unattributed`。
- `events` 为 `{ type, at?, role?, targetRole?, agentId?, detail?, latencyMs? }[]`，`type` 为 `collaboration | recall | compact | prefix-change`。事件和 `segments` 与该次调用一起持久化。
- 可传 `context` 进行四引擎专属拆解，字段见下节；它与 `segments` 互斥。服务把本次真实指标传给投影器，调用方不得在 `context` 内另传指标。

计数为非负安全整数，耗时为非负有限毫秒数；缓存计数不得超过输入总量。`cacheHitRate = cachedTokens / promptTokens`（输入为零时为零）；`contextPct = promptTokens / contextWindow`，两者为比例而非百分数，窗口超限时占用率可以大于 1。

## 四个投影器输出可直接显示的构成

没有实测分块时，`recordTurnUsage(entry, request)` 按消息来源估算 `breakdown.modules`，再按本次实际输入 Token 总量分配。AT 的 `worldbook-history` 消息和 `retainedStaticLore` 封装归入「世界书触发」，包括先前触发、本轮仍随历史保留的条目。`staticLore` 表示正文可复用，不代表作者设为常驻。普通 `worldbook` 消息只有明确标记 `constant: true` 才计入「世界书常驻」。旧记录保留原估算，未保存的请求正文无法从用量库还原。

统一导出 `projectStContext`、`projectAtContext`、`projectLwContext`、`projectWorkshopContext`。公共输入为 `{ promptTokens, cachedTokens, contextWindow }`；公共输出包含这三项、`scene`、`cacheHitRate`、`contextPct`、`segments`、`alerts`、`shouldSuggestCompact`。

- ST：`cardBaseTokens, worldbookTokens, worldbookHitCount, presetTokens, historyTokens`，输出角色卡、命中世界书、预设、历史构成和命中数。
- AT：`staticPrefixTokens, memoryRecallTokens, hotPushTokens, directorStyleTokens, recentTurnsTokens, prefixStable`；可另传 `previousCacheHitRate`。前缀不稳定时输出 `prefix-changed`；相同模型上一调用与当前命中率相差至少 0.30 时输出 `cache-drop`。没有前值时不把低命中率称为骤降。
- LW：`staticWorldTokens, stateSnapshotTokens, historyTokens, roleBreakdown`。`roleBreakdown` 按上述岗位键分组，已参与岗位提供 `{ promptTokens, cachedTokens, completionTokens, latencyMs, events? }`，未参与岗位输出零值；输出岗位汇总和按事件时间排序的 `collaborationTimeline`。分块描述本次请求，岗位计数描述协同开销，两者不互相替代。服务入口中，本次岗位计数始终取该调用的真实 Usage 和耗时，同行岗位可由 `context.roleBreakdown` 补充；嵌套岗位事件与 `entry.events` 合并为本次调用的统一事件源，缺省时间取 `recordedAt`，缺省岗位取所在岗位。会话及七天统计只累计真实调用，不重复累计上下文中附带的同行用量。
- 工坊：`harnessState, warnPct?`。可传 `dsh-harness` 的 `tokenMeter.snapshot()`、持有实时 `tokenMeter` 的 Agent 上下文，或 `api.agents.readHarnessState({ sessionId })` 返回的 JSON；指标省略时取快照 `lastTurn.usage` 和配置的 `contextWindow`。HUD 的累计计数和 `estimatedTokens` 保留在 `harnessStats` 中，构成及占用率使用最新记录的 Usage；达到 `warnPct / 100` 时 `shouldSuggestCompact: true`，默认阈值 80。

正式传输层通过 `onModelUsage` 逐请求记录原始用量；已采样时不得用整轮汇总再记一次。工坊的 HUD 和上下文估算用于辅助检查，不能替代这些原始读数。调用失败、取消、用量不齐等情况须查原请求账本，不能根据看板的调用数判断是否收费。

## 会话与七天查询

`readSessionInsight(scope)` 按完整五字段作用域隔离，返回：

- `latest`：最新真实调用及其投影；`composition`：该调用的构成数组。
- AT 正式请求从宿主调用上下文保留阶段 atStage（writer、settlement、options 或 actor）。有主笔记录时，latestWriter 提供同一分支最近一次主笔调用；双端游玩底栏以它的上下文、构成、命中率和告警为准。缓存骤降只和同模型同阶段比较。旧记录未标记阶段，不按用量大小推断。latest、时间线和七日统计仍覆盖后台调用。
- `timeline`：最近 20 条真实调用，按时间和数据库 ID 从早到晚排列，每项含真实计数、模型、岗位、耗时、比例和告警。
- `alerts`：最新调用的告警；`shouldSuggestCompact`：最新工坊调用是否达到配置阈值。
- `roleBreakdown`：最近 20 条调用的各岗位合计；`collaborationTimeline`：这些调用所附事件按时间排序。

空会话返回 `latest: null`、空构成/时间线/告警、零值计数和各岗位零值。缓存骤降只比较相同完整作用域、相同模型、相同岗位的前一条调用；切换模型或岗位不构成骤降。新会话第一条记录的前缀变动仍可独立告警。

`readSevenDaySummary({ now?, runtimeId? })` 返回 UTC 今天和前六日的 `days`、`totals`、`byScene`、`byRole` 和窗口起止时间。包含起点、不包含晚于 `now` 的记录。每组 `turnCount` 是已采样的调用数，输入、输出合计包含没有缓存读数的调用。多岗位分开计数；`runtimeId` 可限定运行端。

- `cacheReportedCalls` 为报告缓存读数的调用数，`cacheMeasuredPromptTokens` 为这些调用的输入总量。`totalCachedTokens` 只合计已知命中，`cacheHitRate` 按这些输入加权，`avgCacheHitRate` 是已报调用比例的算术平均。例如两笔输入 100、900，只有前一笔报命中 80：整体输入 1000、可比输入 100、命中率 80%，覆盖 1/2 笔。
- 有采样但无缓存读数时，缓存合计和两项比例均为 `null`；空组保持原零值，用 `turnCount` 区分。历史记录的正数能证明命中，未区分来源的旧零值无法还原，按未报读取，不修改原件。

低层入口 `createContextInsightStore({ dataRoot?, filename? })` 暴露 SQLite 存储；通常由服务管理它的生命周期。`schema.mjs` 导出常量、Usage 解析和字段校验，供网关复用。
