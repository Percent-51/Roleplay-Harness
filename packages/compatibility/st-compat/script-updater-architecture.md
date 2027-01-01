# ST Shell：独立变量更新器与请求内骰池（兼容层 v1，宿主默认关闭）

兼容层提供两条独立通道：组包时给已授权的 EJS 提供同步骰池；正文提交后，让本地更新器从该楼快照提出一次变量补丁。两者分别授权，不共用 VM。脚本没有直接写档、发请求或下载代码的能力。

## 原卡要求与已知缺口

2026-12-16 用 `compileStShellCard` 只读检查 `<RPH_STORAGE_ROOT>/test-cards/st/sources/` 下原 PNG 的声明、世界书和调用点。未执行原脚本、未获取远程依赖；卡片、脚本和模型材料不随公开包分发。

| 样本 | 实际可见的要求 | 不能据此推定的能力 |
| --- | --- | --- |
| `pending-license/剑与汽水.png`，卡名「剑与汽水7.0」 | 15 条世界书，11、13、14 涉及 `stat_data`。启用的是含 `fetch` 的自动更新加载器（2,331 个 JS 字符，2,571 UTF-8 字节），编译后处于 `mvu.pending`。离线版默认禁用，426,168 个 JS 字符、571,929 UTF-8 字节。静态可见 `MESSAGE_RECEIVED`、`GENERATION_ENDED`、`getChatMessages`、`generateRaw`、`updateVariablesWith`、`replaceVariables`、页面对象与动态导入痕迹。 | “离线版”不等于纯计算，也不代表已获启用或模型授权。符号出现不证明入口已注册、每条路径必经或全部 API 可运行。未见世界书直接声明 `mvu_submit_update`，不能让主笔代交一份虚构工具回执。 |
| `artifickoi/ArtificKoi.card.v1.1.0.png`，卡名 `ArtificKoi`，卡内 `character_version` 为 `0.1` | 81 条世界书。启用条目 5 的 PRE 阶段同步调用 `globalThis.MvuHelper.rollPool(count, null, 'PRE')`，数量按分支为 4、5 或 6；条目 9 同步调用 `rollPool(8)`。两处对结果调用数组 `map`，注释标为 d20。还存在 `log`、`settings` 读取和另列的逻辑条目。 | 两个调用点只证明消费形状。未据此确认非空第二参、默认池命名、重抽和跨楼复用算法、日志或完整逻辑引擎语义。文件名不能替代内容版本。 |

《剑与汽水》离线脚本的定位以 PNG 解码后脚本文本的 UTF-8 字节为准，从 0 起算。外层在 13 访问 `window.parent`、287 访问 `document`，12,022 处定义 `BUNDLE_JS`。内部字符串包含动态导入（86,316）、变量更新（88,493 / 88,623）、消息读取（89,117）、模型调用包装（89,916）、事件注册（91,492）及收件分支（109,588）。外层还要创建脚本节点（571,320）、构造 Blob（571,445）并挂到文档头部（571,888）。这不是可单独注册的纯事件入口。当前应保留 `missing`，不能通过截取字符串、模拟空 DOM 或放行加载器冒充原样运行。

现有 `mvu-helpers.mjs::compileMvuHelpers` 只识别特定声明与受限的 `VARIABLE_UPDATE_ENDED` 消费者。`pending` 是待处理清单，不是自动执行队列。`ejs-template-renderer.mjs` 的请求会话不能替代后台事件循环。`st-shell-session.mjs` 在候选提交前判定 `variableUpdate`，`missing` 只说明本次没有收到结算，不能证明事件脚本已运行。

## 谁能授权，谁能写入

1. 导入只生成静态能力报告：本地来源、脚本 ID、启用状态、内容摘要、版本、依赖和未满足的能力。拒绝网络加载器、远程或动态模块解析、透传宿主对象。不得自动选择同名离线版、执行卡内嵌套的代码字符串，或移除不支持的片段后宣称兼容。复杂原件先由作者提供可审阅的本地纯逻辑入口，或采用独立实现且通过行为对照的声明式适配；不搬运第三方受限实现。
2. 默认关闭。用户在可信宿主界面明确选择本地版本、授权范围和可写变量路径。授权键绑定五维作用域、卡定义修订、脚本 ID 与内容摘要、能力版本；更新、换档、分支切换都不得继承未授权版本。禁用脚本必须先显式选启，不能让卡片自签。私有授权存宿主侧，导入存档、UI 消息和工具参数均不能携带有效授权。
3. 独立能力 `script.rollPool`、`script.update`、`script.generate`，互不蕴含。第三项另需现有模型授权、用户确认发送范围和预算，只允许经宿主代理。写入前重新核对原授权、当前声明与路径，撤权即取消。既有 `mvu.submit_update` 按版本检查，`mvu.protocol`、当前 schema、只读路径和禁用 `[InitVar]` 保护不变。

## 组包时：同步、可重放的骰池

- 仅在受权的 prompt 会话中安装冻结的窄接口，按实测调用形状验证参数。建议第一版仅接上述两种签名，拒绝未知参数，结果为长度匹配、每项 1–20 的整型数组副本。不要用常数、空数组或空函数冒充成功；`log`、`settings` 另做输入审计，不能透出宿主配置。
- 宿主生成一次抽取回执，键包含作用域、卡版本、逻辑生成 ID、目标候选、池和调用位置（条目及本次执行序号）。命名池与默认池隔离。重复处理同一调用读同一回执；重生成才建新候选。回执随候选 CAS 保存，重试取回原回执，显示、冷开、切换 Swipe 和变量重修不再抽取。`display` 不可新建或推进骰池。该重放规则是拟议契约，原卡实际重抽边界需作者样例确认后才标记保真。

## 正文提交后：一次事件、一个候选、一次比较写入

事件 `assistant.committed` 由会话在正文 CAS 确认后发出。收件和生成结束是同一楼的两个通知来源，不订阅两次。首期仅处理最新、有效、未结算的助手候选；开场、预览、旧楼、展示回放、撤销及修复提交不触发。已有 `applied` 不叠加；`failed`、混合通道、续写或先前部分更新须显式进入修复流程。

- 宿主从提交结果构造只读 JSON 副本，按已批准的消息数量、长度和路径投影。`scope`、修订、操作 ID、授权、凭据、所有非活动候选和原始存档句柄不交给脚本。操作 ID 由宿主签发并按逻辑事件去重。只有当前进程收到正文提交成功回执才启动一次；没有可从存档恢复的可执行队列。成功收据随变量提交持久化；冷开不重发（包括中断任务），未结算由玩家确认后手动修补。未确认提交先读盘核实，不能盲重投。
- 每个任务独占短命 QuickJS 运行时与上下文，放入可终止的隔离工作线程。复用本项目 `ejs-template-renderer.mjs` 的内存上限、CPU 中断、AbortSignal 与句柄回收模式，不复用模板全局对象。只给冻结的只读输入、受控运算与返回值；不暴露网络、DOM、文件系统、模块加载、宿主计时器、环境变量、动态编译或真实模型函数。无任意 URL 例外。脚本读取、解包、编译、运行和结果序列化分别限额，按 UTF-8 字节而非文件名估算。
- 执行上限：本地入口 1 MiB、VM 32 MiB、编译与运行累计 1,200 ms 中断预算（用单调时钟，扣除代理等待）、VM 墙钟 3 s、微任务 256 个、结果 64 KiB。授权查询、存档读回、VM 与一次代理等待合计 18 s 触发取消；已进入宿主 CAS 的写操作必须等实际回执，不能用超时猜测落盘结果。超限终止 Worker，拒绝未决事件或变量回调。双端发包还需核验这些上限，不因单卡自动扩容。
- `modelIntent` 不是模型请求。获单独批准后，暂停同一 VM，不重放脚本，由宿主校验允许的输入字段、目的、次数和费用，使用用户选定的模型配置，至多一次；不接受脚本指定地址、密钥、工具或系统角色。结果只作不可信数据交给原 VM 中挂起的 Promise，不执行模型返回的代码。超时、撤权或结果来迟不自动续费重试。
- 只接收有界 JSON 操作；拒绝原型键、路径越权、不可变字段、整档替换、非有限值和混合正文。`updateVariablesWith` 等原接口的效果只能表达为经审核的候选差量，不能让回调直接得到宿主对象。任何操作失败拒绝整批，保留已提交正文与原状态。

## 与现有变量通道合流

沿用 [只修变量契约](./variable-repair.md)。`st-shell-session.mjs` 中 `pending` 互斥、`assertAccess`、`settlementCheckpoint`、活动槽、操作去重和 `commit({scope,expectedRevision,candidate,signal})` 是唯一写入边界。后台任务等待期间不占生成锁；结果返回后在同一会话锁内二次校验目标、正文身份、定义版本及授权。发生新楼、改写、续写、换 Swipe、修复、撤销或换支时原任务过期，禁止刷新修订号强行覆盖。

| 已验证来源 | 提交方式 |
| --- | --- |
| 原请求已签发且当前仍获授权的工具更新 | 走现有 `repairVariables` 的 `submit` 变体：v1 保留唯一 `mvu_submit_update` 调用 ID 与完整工具包；v2 走已解包 `operations` 与原版本校验。不得从脚本声明推断签发。 |
| 确认后的严格普通更新块或绝对值纠偏 | 继续使用 `block` 或 `manual`，保留现有限制。旧档无基线只允许现行单次手动修复。 |
| 独立脚本提案，无工具签发 | 仅用私有提案入口，共用修复的校验、状态投影和 CAS，不伪装为工具或手动修改。工具必需卡不能转走此路。无完整变量定义、授权或可验证入楼基线时只显示受限诊断。 |

以入楼基线重算整楼，先验证补丁、`mvu-protocol.mjs::validateMvuState`（完整协议）与现有状态约束，再一次提交变量域、活动槽 `variables/data`、更新回执和操作收据。正文与消息 ID 原样不变。沿用最新修复的一次性进程内撤销令牌，撤销不复活已消费事件。失败仅返回进程内任务状态，不假造 `variableUpdate: applied`。诊断只含阶段、来源 ID、错误码和可行操作，不记录正文、变量、脚本或密钥。

## 接入 `rph-0.2-st-shell-host.mjs`

### 1. 只在可信宿主装配

读取 `compiled.pendingRuntime.scriptDiagnostics` 做审批预览。静态 `blockers` 描述默认未装配状态；实际执行看任务回执。用户确认黄色高风险项后，在 `createStShellSession` 传入：

```js
scriptUpdater: { scriptId, authorize, generateRaw, signal, generateTimeoutMs: 15000 }
```

只选择一条已启用的本地纯事件脚本。`generateRaw`、`signal` 和超时可省略；拒绝或撤回授权时立即中止对应信号或调用 `session.cancelScriptUpdate()`。发布时需带上相邻的 `script-updater-worker.mjs`、现有 QuickJS JS 绑定与 WASM，且宿主支持 Node Worker。不能保证隔离和 CAS 的平台保持关闭。

### 2. 两张授权单分别查验

`authorize(binding)` 查询已批准的授权，不要在每次复验弹窗。拒绝返回 `null`。`assertAccess(binding)` 也必须严格返回 `true`。授权单必须匹配整个卡片身份和版本，不得跨分支复用：

- 身份：`scope.{workspaceId,runtimeId,workId,sessionId,branchId}`、`capability`、`version:1`、`cardVersion`（原 character_version，允许空）、`definitionRevision`、`worldbookRevision`（无修订为 null）、`scriptId`、`digest`（UTF-8 SHA-256）。
- 本次目标：`operationId`、`messageId`、`swipeId`、`expectedRevision`。宿主变更定义或世界书须推进修订；若配置 `definitionFor`，返回的 `data` 须含当前版本与完整脚本声明，以便重新核验摘要。

| 能力 | authorize 精确返回值 | 额外检查 |
| --- | --- | --- |
| `script.update` | `{grantVersion, paths: [['背包','钱']], historyLimit:1}` | 每条均需 `state.edit`。只投影获准读写的现有对象叶，1–128 条；含本楼在内最近 1–16 条可见对话，总输入 ≤128 KiB。 |
| `script.generate` | `{grantVersion}` | 另需 `model.generate` 和独立代理回调。不能用上一行的返回值代签。 |

`grantVersion` 为非空字符串，换配置必须换版。代理回调 `generateRaw({ordered_prompts,signal})` 仅返回非空正文字符串，不传连接配置、工具、请求记录或其他会话。失败抛错，原文不跨边界。仅接受 1–16 条 user/assistant 文本，总输入 ≤32 KiB，每任务最多 1 次非流式调用，单次及累计输出 ≤16 KiB，等待上限 15 秒。回调须异步、响应取消，不得在主线程同步阻塞或自行重试。

### 3. 本地脚本入口

本次正文确认提交后，已获准的本地更新脚本可以用 `MESSAGE_RECEIVED(message_id, type)` 区分 `normal`（普通生成）与 `regenerate`（重生成）。类别来自本次提交，不从历史消息或候选序号推断。`GENERATION_ENDED(message_id)` 仍只传一个参数。同一个处理函数若注册了两种事件，仍只执行第一次登记的那一项。续写只给已订阅的卡面发送收件通知，不运行本更新器；回看、编辑或切换候选不重复结算。

```js
eventOn(tavern_events.MESSAGE_RECEIVED, async id => {
  const [{ message }] = getChatMessages(id);
  const text = await generateRaw({ ordered_prompts: [{ role: 'user', content: message }] });
  await updateVariablesWith(v => {
    v.背包.钱 = Number(text);
    return v;
  }, { type: 'message', message_id: id });
});
```

示例要求本卡已初始化数字叶、单独批准模型发送，且代理约定返回余额数字。纯本地逻辑直接计算，不调用模型。支持 `eventOn` / `eventOnce`，先派发 `MESSAGE_RECEIVED`，再派发 `GENERATION_ENDED`，同一函数只登记一次（最多 16 个）。`getChatMessages()` 返回冻结的 `{message_id,role,message}` 列表，编号、负索引或区间仅筛选获批窗口。`updateVariablesWith(fn)` 支持同步或异步回调；也可用 `replaceVariables(object)` 提交完整获批投影。可选第二参数只接受当前消息域。每批最多 16 个投影、128 次叶值变更；拒绝增删键、数组投影、变类型、越权或未完成的更新。

### 4. 提交与回执

`send` / `regenerate` 先返回原正文回执。立即保存本次 `session.waitForScriptUpdate()` 的 Promise。完成后按 `applied`（含 revision、operationId、messageId、swipeId、variableUpdate、undoToken）/ `rejected`（code）/ `skipped`（code）刷新。后台代理等待不占生成锁。撤销用现有 `undoVariableRepair`，同进程有效；冷开只读已提交结果。

宿主提供 `readCommittedSnapshot({scope,signal})` 可在回写前比对磁盘目标。`commit` 收到 `scriptFence` 时，在与撤权串行化的 CAS 临界区读当前五维存档，执行 `await scriptFence.verify(saved)`，再核对信号和存档修订并原子写入。不要把 fence 函数、授权或令牌序列化进存档；已确认的写入以 CAS 回执为准。

### 失败处理

ST_SCRIPT_UPDATE_DENIED / ST_SCRIPT_GENERATE_DENIED 需分别审批；ST_SCRIPT_UNSUPPORTED 表示禁用、加载器或不支持的本地入口；ST_SCRIPT_INELIGIBLE 表示非待结算楼或工具专用卡。ST_SCRIPT_STALE / ST_SCRIPT_ABORTED 不重试；ST_SCRIPT_LIMIT / ST_SCRIPT_TIMEOUT / ST_SCRIPT_PENDING / ST_SCRIPT_RUNTIME 表示超额、超时、未决或运行失败。ST_SCRIPT_GENERATE_LIMIT / ST_SCRIPT_GENERATE_TIMEOUT / ST_SCRIPT_GENERATE_FAILED 表示模型预算、等待或代理失败。ST_SCRIPT_PATCH 表示投影或候选不合规；既有状态校验、权限和 CAS 错误仍拒绝。不要从日志恢复任务或把失败标成已结算。
