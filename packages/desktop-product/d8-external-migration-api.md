# D8–D10 外部聊天与资产迁移 · v17 / v27

`POST /api/rph-0.2/external-migration`，同现有连接认证、Origin 和实例校验。JSON `{instanceId,method,input}`；成功 `{ok:true,value}`，失败 `{ok:false,error:{code,message,line?,resolution?}}`。只发送下列字段。提示、姓名、聊天、书和正则片段均为不可信文本，只用 `textContent` 展示。不要回传体检对象、目标卡、状态、记忆正文或文件路径。

## 选文件 → 看差异 → 用户确认

| method | input | value |
|---|---|---|
| `inspect` | `{text}` 或 `{base64}` 二选一，UTF-8 原文或标准 Base64，无 data URL 前缀 | `{inspectionId,expiresAt,bytes,kind,report,branches,activeBranchId}` |
| `preview` | `{inspectionId,branchId?,offset?,limit?}` 聊天默认活跃线；资产不传分支 | `{offset,total,items,nextOffset}` |
| `planChat` | `{inspectionId,runtimeId,workId,sessionId?}`，省略根会话 ID 时服务端分配 | `{planId,runtimeId,workId,activeSessionId,branches}` |
| `commitChat` | `{inspectionId,planId,confirmed:true,confirmation}` | `{archiveId,runtimeId,workId,activeSessionId,branches,activationWarning?}` |
| `planAsset` | `{inspectionId,name,scope,enabled}` | `{planId,scope,name,enabled,format,itemCount,expectedRevision,application,notice?}` |
| `commitAsset` | `{inspectionId,planId,confirmed:true,confirmation}` | `{scope,format,application,revision,ids}` |
| `previewMemory` | `{handoffId,offset?,limit?}` | `{action,sessionId,offset,total,items,nextOffset}` |
| `confirmMemory` | `{handoffId,action,confirmed:true,confirmation}` | `{sessionId,action,status:'accepted'}` |

上传默认最多 16 MiB（解码后），HTTP 信封最多 24 MiB。每个认证实例最多 8 份体检、合计 32 MiB 原文件，默认 10 分钟绝对有效期；到期、容量淘汰、成功提交、关闭或换实例后重新体检。`expiresAt` 为 Unix 毫秒。每次重新规划替换旧 `planId`；确认严格绑定最后一次预览的目标、版本及启用策略，另需宿主 USER 证明。取消时不调用提交，原件到期释放。

`kind` 为 `chat` 或 `asset`。`report` 提供 `format,label,branchCount,floorCount,alternativeCount,hasVariables,hasState,hasSummary,itemCount?,warnings,unsupported,omittedDiagnostics`。两类诊断各返回前 100 个类别，字段为 `code,message,count,line?`，省略总数见 `omittedDiagnostics`。聊天格式为 `st-jsonl/branches-jsonl/messages-jsonl`，资产格式为 `worldbook/regex/prompts/st-preset`。分支摘要含 `branchId,parentId,name,forkFloor,floorCount`；`activeBranchId` 是源指针，不能当成目标文件名。一次最多 256 支，标识限 256 字；资产返回空树及 `null` 指针。

分页从 `offset:0` 开始，`limit` 默认 20、最大 50，`nextOffset:null` 表示结束。聊天行 `{floor,role,name,text,truncated,alternatives,selected}`，楼号从 1 起，候选索引从 0 起。资产行 `{name,text,truncated,replacement?}`；记忆行 `{floor:number|null,text,truncated}`。`text` 限 2048 个 UTF-16 单位，正则替换预览同限。截断只影响预览。预览不返回原件、扩展对象、可运行配置或归档路径。

用户核对目标、分支和提示后，再 `POST /desktop02-approval` 发送 `{kind,proposalId}`，将响应 `value.confirmation` 传给提交操作。聊天、资产的 `kind` 分别用 `migration-chat`、`migration-asset`，`proposalId` 用 `planId`；记忆用 `migration-memory` 和 `handoffId`。每次重新提交都要新票。宿主需先登记这三类审批，不能复用其他用途的确认票。

### 聊天

目标 `runtimeId` 为 `sillytavern` 或 `agent-tavern`，`workId` 必须已存在。整棵树一次迁入，计划和完成回执中的每支都含 `branchId,sessionId,parentSessionId,revision,warnings,stateSource`。根 ID 用安全短标识，子线按清单分配 `-b1` 等后缀；任何冲突都需换一个根 ID 重新规划。ST 仅支持原 shell 的 `.png` 作品；采用本机已发布版本不表示外来聊天与它同版。作者注释频率、计时器、历史回退与私有扩展不能按完整协议重放。读回所有分支和独立只读原件后才切换活跃指针。`archiveId` 是归档回执，非客户端文件访问权。

先按 `activeSessionId` 找出将继续的分支。每支的 `stateSource` 只说明计划和迁入完成时实际采用的状态来自哪里，两次结果一致：

- `{kind:"target-initial"}`：本支没有可用快照，使用目标作品初值，仍给出 `NO_SNAPSHOT`。ST 取目标卡编译初值，不重演开场。
- `{kind:"chat-metadata"}`：采用该支聊天元数据中的快照。
- `{kind:"message",floor}`：采用该支原聊天第 `floor` 楼的快照。开场和系统楼都计入，第一楼为 1。后续楼没有快照时，来源仍是先前那一楼，不改成最后一楼或导入后的回合号。

文件级 `hasState` 可能只来自未选稿或其他分支。有效的空对象也是快照。来源不包含状态值、候选号或原文，不代表所有进度已恢复。

AT 计划另含 `memory:{action,count}`。历史轮保持关闭，不补造结算或记忆回执；自下一轮起由 AT 结算。无助手开场、独立系统楼、空正文、旧快照不兼容、只带选中候选等差异以分支警告展示。`AT_STATE` 必须先对齐作品变量表，`AT_CHECKPOINT_SIZE` 需分批存储支持；两者均阻断整个计划。

提交后 AT 每支附 `handoffId`，供用户另行预览并确认 `import`（已有摘要）或 `rebuild`（无摘要）。交接票独立保留 10 分钟、至多 256 张，在继续游戏前处理；服务重启、会话变更或调用开始后不可再使用。确认只向对应受信端口交接，不由迁移服务生成、结算或直接写入记忆。`accepted` 只表示执行端受理。

### 资产

`scope` 为 `{kind:'global'}` 或 `{kind:'work',runtimeId,workId}`。`enabled` 必须显式布尔值，不改变原本已禁用的规则。名称限 128 字，正则每批最多 256 条。全局写原引擎配置库，`application:'global'`；作品写现有工坊工作副本，`application:'draft-only'`，须另行采纳才会影响正式版。全局预设启用会替换当前激活项；缺少历史占位的片段不得直接激活。作品预设只支持未启用草稿，不覆盖已有预设，回执 `ids:[]`。其余 `ids` 为新增库项或草稿条目 ID。原生 AT 书只投影其支持的字段，双端须展示计划 `notice`。聊天导入不会顺带安装资产。

## 失败与恢复

| code | 双端处理 |
|---|---|
| `MIGRATION_ACCESS` / `MIGRATION_CONFIRMATION` | 重新核对登录、目标授权或本次审批票。认证失败 HTTP 403。 |
| `MIGRATION_SIZE` | HTTP 413；核对原文件和请求信封上限，优先用 Base64 上传原字节。 |
| `MIGRATION_INPUT` / `HOST_02_INPUT` / `INPUT_INVALID` | 核对请求字段。若 ST 计划返回 `MIGRATION_INPUT` 并指出空分支或正文与选稿不符，按清单位置及楼号核对原稿。整批尚未写入，仍可预览。其余业务错误 HTTP 400。 |
| `ENCODING`、`JSON`、`DUPLICATE_KEY`、`NUMBER`、`DEPTH`、`EMPTY`、`UNSAFE_KEY`、`CREDENTIAL`、`FORMAT`、`METADATA`、`MESSAGE`、`BRANCH`、`WORLDBOOK`、`REGEX`、`PRESET` | 体检错误，按 `line`（从 1 起）和 `message` 修复后重选文件。 |
| `MIGRATION_INSPECTION_INVALID` / `MIGRATION_PLAN_INVALID` | 前者重新体检，后者重新规划。 |
| `MIGRATION_TARGET` / `MIGRATION_TARGET_STALE` / `MIGRATION_CONFLICT` / `MIGRATION_BUSY` | 核对作品与存档版本、改用新根 ID 或等管理操作结束，重新预览。 |
| `AT_STATE` / `AT_CHECKPOINT_SIZE` | 展示 `resolution`；不允许强制覆盖。 |
| `MIGRATION_READBACK` / `MIGRATION_FAILED` | 核对存储、原件与配置后重试。 |
| `MIGRATION_ROLLBACK` / `MIGRATION_ACTIVATION_UNKNOWN` / `MIGRATION_ASSET_PARTIAL` | 不自动重试。刷新库和活动档，交宿主核对变动文件或配置。成功回执带 `activationWarning:true` 表示已核实指针切换，切勿再导入。 |
| `MIGRATION_ASSET_POLICY` | 更改作用域、启用策略或文件后重新预览。 |
| `MIGRATION_MEMORY_STALE` / `MIGRATION_MEMORY_UNCONFIRMED` | 会话已变化、票据失效或执行结果未确认，先核对记忆库，不重复执行。 |
| `MIGRATION_MEMORY_IMPORT_UNAVAILABLE` / `MIGRATION_MEMORY_REBUILD_UNAVAILABLE` | 对应宿主端口未接，聊天已独立导入，不必重导。 |
| `HOST_02_RETIRED` | 实例已关闭，重连后重新体检。 |

## 主宿主最小挂接清单

入口 `rph-0.2-external-migration-service.mjs` 导出 `createExternalMigrationService02`、`EXTERNAL_MIGRATION_ENDPOINT_02`、`createMigrationSessionBatch02`。只给 Node 宿主注入 owner；UI 只读 `bootstrap.externalMigration:{endpoint,methods,maxFileBytes,memoryExecution:{import:boolean,rebuild:boolean}}`。

`memoryExecution` 分别表示本实例是否注入 `importMemory`、`rebuildMemory`。v17/v27 仅当 `memoryExecution?.[branch.memory.action] === true` 时展示对应执行按钮。缺失或为 false 时仍可导入聊天、预览摘要与差异。能力位不替代授权、二次确认或存档版本检查。

1. **运行时**：`rph-0.2-bootstrap-runtimes.mjs` 已有 `stShell`、`agentTavern.agentStoreFor`、`sessionManagement`、`characters`。在能访问现有 `managing` 的位置额外导出 `withSessionBatch: createMigrationSessionBatch02({managing,check,managementOwner,retireSession})`，使批量迁入与该作品正常游玩写入、管理操作互斥。它在锁内调用内层管理 owner，避免重入同一把锁。单独运行时服务按数据根在进程内串行化迁移操作，不代替其他宿主写入者的锁。
2. **可信装配与审批**：`rph-0.2-trusted-bootstrap.mjs` 的 `adapters` 向 real-host-adapter 传入 `migrationPorts:{stShell:runtimeOwner.stShell,agentStoreFor:runtimeOwner.agentTavern.agentStoreFor,withSessionBatch:runtimeOwner.withSessionBatch}`。在 `/desktop02-approval` 类型白名单加入上述三种 `kind`，要求非空 `proposalId`，沿用 `consumeApproval` 的单次消费和 ID 比对。没有授权的实例不得用常量真值替代审批。
3. **认证适配器**：`rph-0.2-real-host-adapter.mjs` 新增 `migrationPorts` 注入参数，在 `workingCards` 创建后初始化。`assertRequest` 成功返回当前连接，`proof` 对 `migration.<method>` 先验连接，涉及作品/记忆时再验目标，必须返回 `true`。`readStTarget` 可选，仅供带额外逐卡编译策略的宿主，返回 `{workId,revision,characterName,initialState,source?}`；默认从正式 PNG、已发布版本与现有编译器读取。

```js
const migration = await createExternalMigrationService02({
  ...migrationPorts, dataRoot: dirname(persistenceRoot), workspaceId: scope.workspaceId,
  instanceId, assertRequest, assertAccess: proof, stCharactersRoot: originals.stCharactersRoot,
  assertUserConfirmation: decision => assertUserConfirmation({ ...decision, connection, request: context.getStore()?.request }),
  sessionManagement: playService.sessionManagement, engineConfig: engineConfigService, workingCards, onDiagnostic,
});
```

4. **路由与关闭**：`rph-0.2-desktop-entry.mjs` 将 `EXTERNAL_MIGRATION_ENDPOINT_02` 加入 `manifest.routes`。real-host-adapter 的 `handler` 在 `extensions` 过滤前对此路径调用 `context.run({ request, principal:null }, () => migration.handler(request,response))`，沿用 `accepted` 跟踪。进入原 1 MiB 扩展读取器会截断上传，不能先读 body。合并 `...migration.bootstrap`，关机时先 `await migration.retire()`。已完成认证和解包的其他 Node 路由可调用 `migration.invoke(endpoint,method,input)`，不绕过 `assertAccess` 和审批。
5. **可选记忆执行端口**：`importMemory({scope,fence,handoffId,suggestions})`、`rebuildMemory({scope,fence,handoffId})`，`scope` 为五维身份，`suggestions` 含来源行、可选楼号和完整 `text`。接收方在写入前复核原 store 的 `isCurrent(fence)`，按 `handoffId` 去重，接受时返回 `true`。未接端口按上表返回不可用。

归档在 `dataRoot/rph-0.2/external-migration/originals/<archiveId>.json`，按排他新建、只读权限与内容读回保留已校验的源 JSON 值和源分支到新会话的映射，不含 UI 文件读取 RPC。聊天提交采用原 owner 单档原子写、整批冷读和失败逆序清理；清理前核对文件身份，不删并行替换档。这是进程内操作失败回滚，不是跨进程断电事务。全局多正则和预设激活按原配置 revision 逐次提交，失败按原 CAS 补偿，不覆盖并发编辑。
