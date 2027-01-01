# RPH 0.2 · LW 舞台与工坊接口

下列 LW 端点与 `play` 使用同一个可信宿主会话。请求带同源 Cookie，POST 还须同源 Origin。除二进制上传外，POST 使用 JSON 对象，允许附本实例 `instanceId`。**响应直接取顶层字段**，不经过通用 RPC 的 `.value` 解包。错误为 `{ok:false,error:{code}}`。

## 导入作品

1. `POST /api/rph-0.2/lw-package/inspect`：`Content-Type: application/octet-stream`，正文为单 PNG 或 `.rphpack` 原字节，最多 128 MiB。`X-RPH-File-Name` 只作显示，服务端不使用客户端路径。返回 `{ok:true,stageId,inspect:{format,packageRevision,bytes,archiveBytes,totalBytes,entries}}`；`entries` 为文件数。会话最多同时暂存 4 份，体检完成后 10 分钟过期。
2. 作者确认后 `POST /api/rph-0.2/lw-package/install`，发 `{stageId,expectedRevision:inspect.packageRevision}`。正确匹配的暂存号只消费一次，重新读取并校验载荷，绝不覆盖同 ID 作品。成功 `{ok:true,workId,title,packageRevision}`，刷新书架并走原 `playOpen`。
3. `GET /api/rph-0.2/lw-package/issues` 返回 `{ok:true,issues:[{packageRevision,code}或{workId,code}]}`。读取失败不能显示为零故障。

## 舞台 v2

以下均为 `POST /api/rph-0.2/lw-stage/` 下的 JSON 子路径。只有受信外框调用 HTTP，作品经独立 MessagePort 通信。

- `mount`：从打开结果取 `{workId,sessionId,branchId,openingId:opening.id,packageRevision:stage.packageRevision,cycle:stage.cycle,device}`。设备布尔键 `input,audio,presentation,narrative,ack,panel,panelWrite,collections,images,rebirth,opening,immediateAction,turn,ledger,llmAssist`，可带 `formFactor`。授权取服务端策略、作品声明与设备交集（缺省关闭），不接受 `grants`。响应 `{ok:true,entryUrl,frame,initialEvent}`。隔离帧 ready 后交付握手与端口；按 SDK 约定将非空初始事件和后续事件**原样**发到端口，也接受 `{type:"lw:event",event}`。`mountId` 来自 `frame.binding.mountId`。
- `request`：发 `{mountId,packet}`，`packet` 是完整 `lw:request`。收到 `{ok:true,commandId,hostAction:{openInput:true}}` 或 `{ok:true,commandId,hostAction:{setAudio}}` 时，外框实际执行后再向同一端点发 `{mountId,commandId,success:boolean}`，**只转交最终 `{ok:true,reply}` 中的 `reply`**。不得据请求本身执行未获批准的动作。音轨字段是 `status`（playing/paused/stopped）、`volume`、`assetId`。播放失败回报 false；30 秒未确认即撤销挂载。每个挂载一次只交接一条命令。
- 事件也走 `request`：发 `{mountId,afterSeq}`，从 `initialEvent?.seq ?? 0` 开始，取 `{ok:true,events}`，收到后按序推进游标。消息缺口或挂载过期时停音、销毁端口并重新握手。
- `resolve-media`：发 `{mountId,assetId}`，取 `{ok:true,url}`。仅外框凭会话读取，支持 HEAD、GET 和单段 Range；不要把 URL 或 Cookie 发给作品。仅限获准的公开媒体。
- `unmount`：发 `{mountId}`，返回 `{ok:true,hostAction:{stopAudio:true}}`。无论网络是否成功，外框均须立即停止所有音轨、销毁旧帧和端口。切档、切开局、分叉及轮回重新挂载；无有效挂载时保留原生阅读入口。

### 外框与面板的交接

- 集合面板必需 panel、panelWrite、collections、presentation、ack。request 整个 JSON 包含封套最多 1 MiB（超限 HTTP 400，DESKTOP_02_INPUT），collections.commit 每次最多 512 项，超限整批拒绝。不得自动拆分或重放过期序号。检查 reply.ok，不以 HTTP 200 代替动作成功。
- panel.action 按作品清单及独立能力授权；切开局、轮回、模型辅助和提交回合先返回 hostAction.confirmPanelAction:{name,openingId?,actionId?} 与 commandId。外框明确征求玩家同意，再发 `{mountId,commandId,success:true,confirmed:true}`（仅 success 不生效）；拒绝时不得执行。收到 reply.value.remount 后销毁旧挂载并重读存档快照。场记完成另发 frame.updated，面板据此重读。
- image.read 成功时仅 HTTP 外框取到 reply.value:{available:true,type,bytesBase64}；解码为 Uint8Array 放入 bytes、去掉 bytesBase64 后再转交 MessagePort。未配置的可选图片返回 {available:false}。图片不依赖音频能力。

## 按时间与身份新开独立存档

- 同源认证 GET "/api/rph-0.2/lw-package/anchors?workId=apocalypse-edge-v3" 返回 {ok,anchors:[{anchorId,historyId,label,openingId,openingMinuteOfDay,roles:[{actorId,name}]}]}；普通作品返回空数组。actorId 为 null 表示外来者。清单不含个人记忆、关系表或未选底本。
- POST "/api/rph-0.2/lw-package/open" 传 {workId,anchorId,actorId?}，始终创建 living 新档，返回 {ok,snapshot}。snapshot.anchor 仅含 anchorId、historyId、sourceVersion、openingMinuteOfDay 及 player（本人身份与带来源记忆）。不允许提交自定义底本、复用会话、切开局或替旧档换人。
- 后续提交、分叉、续玩沿用 play 和返回的 sessionId；冷开使用 intent:resume，从该档 SQLite 还原。非隔离试读的独立底本若有舞台且通过宿主 `supportsAnchorStage` 校验，按 `snapshot.stage` 挂载 SDK v2 舞台（如《末日边缘》档案仪）；无适配或校验未通过时用原生默认面板。客户端不按作品名推断支持，也不自行加载完整原作。普通开局仍用 playOpen，不传角色选择。

## 工坊：作者记忆、体检与 SDK v2 工程

使用同源会话 `POST /api/rph-0.2`，JSON `{instanceId,service:"workshopSkills",method,input}`。成功取 `value`，失败取 `error.code`。下列每个 input 均带 `scope:{runtimeId,workId}`，沿用 `createDraft` / `readCard` 的身份，不传工程根、作者 ID 或存档。ST、AT、LW 分别为 `sillytavern`、`agent-tavern`、`cooperative-rp-runtime`。

- `authorMemory`：另传 `{action,params}`。`params.scope` 为 `work`（decision/redline/character/foreshadow）或 `author`（全局 style）。`list` 可传 query/tags/offset/limit，回 `{total,items}`；`get` 加 id；`pending` 仅列本作品的提案。`propose` 加 `op:create/update/delete`，创建需 `entry:{kind,text,tags?,pinned?}`，修改传部分 entry，修改和删除均带 id、expectedRevision。展示返回的 before、after，作者确认时 `decide` 仅加 proposalId、approve 布尔值。`AUTHOR_MEMORY_CONFLICT` 重读重提，`AUTHOR_MEMORY_PROPOSAL` 表示非本作品或已处理。未批准内容不注入，模型无 decide 工具。
- `auditWorkshopHealth`：回 `{runtimeId,revision,ok,budget,issues,edges}`。这里的 ok 代表无错误级问题，区别于 RPC 成功。按 issueId 和 targetPath 定位，修订变化后重查，修复仍走原提案审批。引导对话先 `tool_search` 再 `tool_invoke`：`audit_workshop_health`、`search_author_memory`、`propose_author_memory`。

### LW 工程（以下均另传 expectedDraftRevision，来自 readCard.revision）

1. 无模板草稿调 `scaffoldWorkshopProject`，可带 config、placement（stage/side/floating），返回新 `draftRevision`、config 文件与 sources，回写 ui 声明。已有工程调 `openWorkshopProject`；已登记 SDK v2 目录首次打开复制为工作副本。不要对已有模板再次生成。
2. `readConfig` → `{name,config,revision}`，`patchConfig` 加 `{expectedRevision,patch}` 深合并，数组整项替换。`listSources` → `[{name,size}]`，`readSource` 加 name → `{name,text,revision}`，`saveSource` 加 `{name,text,expectedRevision}`。文件修订和草稿修订不同；`WORKSHOP_FILE_CONFLICT` 保留本地输入重读合并，`WORKSHOP_COPY_STALE` 重读草稿。文件保存不修改草稿修订。
3. 单 PNG 先 `stageWorkshopCover` 加 `{base64}`（纯 PNG，无 Data URL 前缀，最多 8 MiB），取 coverId。`exportWorkshopProject` 加 `{filename,coverId?}`，filename 为新文件名（含 `.png` 或 `.rphpack`，不传路径），后者无需封面。返回 `{filename,downloadUrl,packageRevision,workId,format,bytes,archiveBytes,totalBytes,entries,openings,warnings}`，同源带 Cookie `GET downloadUrl` 获取原字节。`WORKSHOP_LINT` 先体检，`EEXIST` 换名。导出不会安装或覆盖原作。

## Batch 1：公开版运行身份

公开宿主只加载 `st-public-agpl@1`。构建生成 `resources/text-runtime-fixed/sillytavern/public-agpl-v1` 和独立的 `resources/st-public-index.json`，安装/恢复只重定位 root；索引是受信安装输入，不能来自作品、备份或待验树。原生 ST 未随包提供时不启动，已请求启动却缺回执时拒绝。旧环境描述不改写；依赖不匹配返回 `requiredRuntime`，不能把恢复文件成功显示为可续玩。

## Batch 1：写入和恢复原则

新建、确认升维与修订保存分别授权。提交前保存 operationId；丢回执先查操作和作品修订，不能重放旧稿。预览由宿主持有，过期后重新预览。公开分享必须通过发布检查，私人备份不得冒充公开分享。外部引用不是授权。游玩先保留原档和 requestId；实时阶段只供显示，不能据此推断写入成功。未知结果不得自动重发。模型列表连通不证明对话能力，能力探测必须显式确认。

### cardUpgrade：新建与修订

同源 POST `/api/rph-0.2`，`{instanceId,service,method,input}`，返回 `{ok:true,value}` 或 `{ok:false,error:{code,message,unknown?,committed?}}`。下列 `operationId` 由客户端在提交前生成并保存（推荐 UUID；字母数字开头、其后字母数字或 `_`、`-`，最长 96）。一项操作一个 ID。`OPERATION_ID` 编号不合规，`AGENT_APPROVAL_REQUIRED` 缺确认，`CARD_UPGRADE_TARGET` 目标不可用或选项冲突，`CARD_UPGRADE_LINT` 需修复体检错误。同 ID 不同参数报 `OPERATION_CONFLICT`。未知结果先查，禁止自动换 ID 重发。

- `cardUpgrade.previewUpgrade({sourceWorkId,target,groups?,sdkVersion?})`：宿主读已入库 ST 原卡。target 为 `agent-tavern`（可带 groups）或 `living-world`（可带 sdkVersion）。返回 `{previewToken,workId,target,report,pack?或workPackage?,lint?}`。`adoptUpgrade({operationId,previewToken,confirmed:true})` 只接受宿主预览。重启后未采纳的预览过期，先核实旧操作；源卡变化或令牌过期 `CARD_UPGRADE_STALE`。旧 `preview` 只用于分析和展示。
- `createLwWork({operationId,workPackage})` 给新工程分配独立 ID；`readLwWork({workId})` 回 `workPackage,editable,revision` 等，只有 editable 可原位改。`saveEditableLwWork({operationId,workId,expectedRevision,workPackage})` 比较不透明修订。旧 `saveLwWork({workPackage,operationId?})` 只允许首次创建，不允许覆盖。`LW_PROJECT_REQUIRED` 表示 SDK v2 舞台不能只拿 JSON 新建，应确认升维或导出完整工程。`CARD_UPGRADE_LW_INVALID` 检查作品清单，`LW_INSTALL_BUSY` 等库写入结束，`LW_WORK_CONFLICT` 另建，`WORKSHOP_COPY_STALE` 保留本地输入并重读合并。
- 成功回 `{operationId,state:'completed',saved:true,runtimeId,workId,revision,...}`。`readOperation({operationId})` 回相同终态或 `{operationId,state:'not-found'|'unknown'|'failed',workId?,code?}`。`OPERATION_UNKNOWN` 表示不能确认，先核对原稿、新作品和修订。预览过期不影响持久化终态。

### 工坊另建作品与原号核对

同一认证的 `/api/rph-0.2/workshop` 上，`adoptCard` 和 `readCardAdoption` 共用 `{ operationId, source, targetRuntimeId, expectedRevision, mode?: 'create', expectedSourceRevision?, atRules?: { groups, proposalId } }`。来源为 `{kind:'project',projectId}` 或 `{kind:'working-copy',runtimeId,workId}`。省略 mode 等同 create；同一工作区内同号换参数报 `OPERATION_CONFLICT`。首次规则采用沿用原批准流程。查询仅查原号，不带批准头；仍须有来源访问与目标导入权。客户端不能指定目标作品号。

成功在原回执上加 `operationId,state:'completed'`，仅首次写入 `created:true`。查无记录 `not-found`、未能确认 `unknown`、确定未写 `failed` 均保留原号和草稿，不自动另建。已交只反映该次交付，不代表后续版本与旧档同步。无号的 `adoptCard` 兼容原调用，更新和临时会话不接受另建号。

重新打开分步项目时，用同一入口的 `listCardAdoptions({projectId})` 找这个项目历次另建的作品。仅查当前工作区本人可读的项目，按照当前目标引擎的导入权和书架可见性过滤。返回数组，每行 `{operationId,targetRuntimeId,expectedRevision,state,workId?}`，稿号较大者在前，同稿按操作号排列，不表示采用时间。只有核实已交且仍在书架的 `completed` 行有作品号。用该行的引擎和作品号列旧档，作者选择后按原档恢复；没有档案不自动开新档。改稿、同名或再次另建不替换上次的关联。

列表只读，`unknown` 是尚未核实，`failed` 是已知未写。对前者，用本行的原操作号、目标、稿号和 `source:{kind:'project',projectId}` 调 `readCardAdoption`，查清后刷新列表，不重发。正式客户端仍须在发送前保存这次的原请求。兼容的无号项目另建仍按原规则返回，宿主另记内部操作号以便重开后查找。升级前的有号记录仅在用当前项目还原的请求与原操作绑定完全匹配时列出；旧无号作品只能由作者从书架选择，不能凭标题、时间或同文归属。工作副本、更新和临时会话不在此列表。

### workshopSkills：写入回执与公开检查

`scope={runtimeId,workId}`。`saveCard({scope,card,expectedRevision})` 保存草稿；`adoptLwDraft({scope,expectedRevision,confirmed:true})` 另建 LW 作品，返回 `workId,revision,sourceRevision`；`saveSource({scope,expectedDraftRevision,name,text,expectedRevision})` 和 `patchConfig({scope,expectedDraftRevision,patch,expectedRevision})` 返回 `name,revision,text` 或 `name,revision,config`。四者均可加 `operationId`，正式客户端务必提交。回原字段及 `operationId,state:'completed'`。`readOperation({scope,operationId})` 仅核实同工作区同一草稿，未知时重读原卡或文件核对修订，不自动重放。`readMaterial({scope,kind:'document'|'web'|'card',text})` 返回宿主分配的 `sourceId,kind,trust:'untrusted',executable:false,writable:false,text,findings`，只作引用。

`auditPublication({scope,expectedDraftRevision})` 检查已打开的 LW 工程并返回 `{publishable,issues:[{issueId,severity,code,targetPath,message,sourcePath?}]}`；`exportWorkshopProject({scope,expectedDraftRevision,filename,coverId?})` 与 `POST /api/rph-0.2/workshop` 的 `workshopCardExport({scope,format,expectedRevision})`（请求体 `{instanceId,method,input}`，成功取 `value.{format,revision,base64}`）可加 `purpose:'public'|'private'`，默认 public。用途不合法 `PUBLICATION_PURPOSE`；公开 LW 包或 AT 卡有错误则 `PUBLICATION_BLOCKED`（`error.issues`），LW 重读检查列表定位。private 仅用于本地备份，不代表可分享。公开导出 ST 或 AT 时，若有实值的结构化接口凭据字段（如 apiKey、access_token、Authorization 及其命名初值），拒绝并给出 PUBLICATION_BLOCKED 与 CARD_CREDENTIAL 问题，不回显字段值。ST 仍不做 LW/AT 剧情审计。工坊助手读取已有卡片时也在原件进入工具结果前检查；遇到这类字段，须在本地清除或换成明确占位符后再让助手读取。此检查不改原卡，不扫描正文、脚本中的示例赋值或普通的剧情 secret 变量。原件本地读取与明确选择私人备份按原契约保真，私人文件不得作为已检查的公开副本。同一工坊端点 `workshopCardSave({scope,card,expectedRevision,operationId?,helperScripts?,initVars?})` 有 ID 时也走 `workshopSkills.readOperation`。媒体 `mediaPlugins.generate({runtimeId,workId,sessionId,revision,messageId,kind:'image',imagePromptPluginId?})` 成功附图时保留 `promptFallback,promptNotice`（有回退时）。宿主回调 `onMediaDiagnostic({code,message})` 不含原提示词、请求或上游原文。

**ST 整卡分享前检查小说来源。** `workshopCardExport` 在核对 `expectedRevision` 后检查实际要导出的稿，包括已保存但未采用的工作稿。标准 JSON 和 PNG 默认为公开分享。检查卡内、根层和扩展中的正式世界书条目、工坊兼容的 `worldInfo`，以及声明的本地压缩书。只要条目的 `extensions.rphNovel` 仍含原文摘录（`excerpt`）或项目号（`projectId`），即使条目停用，也返回 `PUBLICATION_BLOCKED`。`error.issues` 中的 `CARD_NOVEL_SOURCE` 给出受影响的条目数和首处位置；自定义书名和条目键以序位表示，不返回引文、项目号或文件。作者可以另做分享副本并移除这些来源信息。原稿不变；只有明确指定 `purpose:'private'` 才按原样备份，不自动切换用途。此检查不判断正文版权，也不适用于客户端单书下载。

### playComposer：仅限本机的游玩输入稿

`bootstrap.read().capabilities.playComposer === true` 时，正式客户端通过已认证的 `playComposer` 服务单独读写输入稿。`read({bindingId,openingId})` 返回 `{revision,draft}`。ST、AT 用当前 `archiveBinding`，LWN 用 `historyBinding`；`openingId` 用当次 `opening.id` 或 `openingId`，无开场标识时传 `null`。只认当前授权绑定和该开场。宿主按工作区、引擎、作品、存档、分支和开场隔离，切档后旧绑定失效；不从客户端接收路径或存档归属。

`write({bindingId,openingId,expectedRevision,draft})` 同版原子替换，返回 `{revision}`。未写过为版本 0、`draft:null`。`draft={text,pending,returned}`；待核和退回的项只含 `requestId,text`，`pending` 可为 `null`，`returned` 是数组。发送后未再编辑的 `text:null` 仅在有待核原号时成立，主动清空是空串。清空最后一项也保留版本，不复用旧写权。`PLAY_DRAFT_STALE`、`PLAY_DRAFT_STORAGE` 和 `PLAY_ARCHIVE_RETIRED` 分别表示别处已写、本机存取失败和绑定已失效，均不能用原值强盖。

本机输入不加入游玩快照、模型上下文、作者应用、诊断或迁移包。手稿的写入回执不是发言的提交回执；确认已交、失败或未决沿用下方原号规则。

### play：阶段与断线核实

切换当前存档用 `playOpen`，切支用对应的显式分支操作。当前已有另一档或另一支时，旧操作的迟到结果、查原号、停止和等待结算只返回原档的内容与回执，不重新签发 `archiveBinding` 或 `historyBinding`，不改变离线导出目标。切回原档须显式打开；先发出的打开请求不能在更晚的打开已经成功后追改选择。未切档时仍可按原约定读档和刷新绑定。

提交前保存 `{runtimeId,workId,sessionId,branchId,requestId}`（下称 Q）；AT 分支取 `memoryScope.branchId`，LW 另存 `openingId=opening.id`。`playSubmit({...Q,text,...})` 一个意图一个 ID。`playProgress({...Q,version})` 首次 -1，以后传上次版本；LW 必传 openingId。无匹配活动返回 null；有则 `{stage,version,text?,elapsedMs?}`。AT 只按真实事件报告 preparing/retrieval/actor/model/reasoning/tool/writing/settlement/done/failed/cancelled，耗时单位毫秒。版本变化时 text 是临时可见正文的前 16384 字符（可为空），用替换而非追加。进度不代表已写盘。参数错误 `RPH_02_INPUT`。

正式 ST 从预读开始，普通发送（含 `submit` 别名）、续写、确认重生成、命令不得同时在同档排队。另一请求在前一请求结束前到达，返回 `TURN_BUSY`，不留待自动执行。相同文字不是同一请求；待核清原号与意图后，玩家可以再次主动发送。独立存档、普通读取、原号查询和点停仍分别处理。显式错支返回 `PLAY_SCOPE_INVALID`。AT 点停后，只有本次取消、未提交且能从原号确认已取消，才将生成中断明确显示为 `PLAY_SUBMIT_CANCELLED`；不能由上游断线或通用错误推定取消或零用量。

原始材料超出本次送模许可时，派发前可拒绝 `MODEL_INPUT_SCOPE_DENIED`。只有 `modelInvoked:false` 且 `saveState:"not-committed"`、没有已交或未明信号，才报告本次未送模且未提交；不泄露原材料、上游错误或凭据。其他未分类异常仍为 `RPH_02_OWNER_FAILED`，不能猜成权限不足。已交、已调、未知各保留原号核对，禁止引导刷新后重发。

断流或重启后 `playRead(Q)` 读取原档，分支不符 `PLAY_SCOPE_INVALID`（LW `LW_TURN_MISMATCH`）。`requestOutcome:{requestId,state,runId?,outcome?,error?,result?}` 保持旧网关形状：not-accepted 未登记、accepted 在途、terminal 终态（completed/failed/cancelled）、unknown 缺少权威终态。带分支查询时同级 `requestEvidence:{committed?,turnId?,pendingStage?,requiresReview?,reviewed?}` 分别报告正文与人工核对证据，缺 committed 不能当 false。已写正文且 settlement/archive/chronicler 未结只补原阶段；unknown 即使有正文证据也不得重放。LW 旧档查无记录返回 unknown。原请求冲突 `REQUEST_ID_CONFLICT`，已提交 `REQUEST_ALREADY_COMMITTED`，在途 `TURN_BUSY`。

AT 的发送回执只认本支这次实际写入的答楼。若子支受理前的末答已带同一请求号，该楼只属于继承的历史，不能证明新问已保存。明确失败且未交楼时不报已保存；结果未明时保留原号待核。若从玩家楼分支后写入了新答，即使沿用原玩家楼对应的 ID，丢失终态仍能按原号查到该答楼。

从玩家楼分出后再从末答分支，两次保存可能有相同的原楼号和分叉位置。受理时若还没到分叉楼，且上一答不带同一请求号，宿主在本支未决回执内暂记当时的答楼数和修订；只认恰好多出一楼、原号相同且修订更新的答文。核对后清除这对临时值。旧档在分叉范围内缺少受理依据时，保留原答和 `unknown`，不用同文、旧分叉标记或玩家确认来补一条提交证明。

再分叉成功看原号的 `requestOutcome.result`，不给分叉操作签发正文写入证明。重生成后，原发送号仍指向被替换的答楼，确认重生成的请求才指向新答。两次操作即使复用了祖先分支的请求号，也不能把祖先同号的楼当作本支这次的结果。核对时用原档、原支和本次请求号，不重投。

子支确认重生成或从原面板触发回复时，受理不等于已经写入。只填入玩家草稿，或主笔还没交答，即使继承的末楼恰好同号，也不返回该楼的 `committed`。若已经写入但请求终态未能保存，原号可同时显示 `unknown` 和实际新楼的 `committed: true`。旧子支缺少本次动作的写入依据时，不凭继承楼补认。

如果本机已找不到原发送号，在原档调用不带 `requestId` 的 `playOpen` 或 `playRead`。AT 在 `unresolvedRequests` 原有补操作之外，列出本支已受理、已不在途、尚未核对的普通发送：`{ requestId, runId: requestId, error: { code: 'REQUEST_OUTCOME_UNKNOWN', message, retryable: false } }`。只取本档 `pendingSubmission` 指向的同号 `accepted` 回执；须为跟踪中的 `send`，作品、存档、分支和已记录的作用域都与当前档相符。补结算、补建议仍以 `AT_STAGE_OUTCOME_UNKNOWN` 分开核对。

这个号只用来找回请求。用原档的 `branchId` 和该号再调 `playRead`，从 `requestOutcome`、`requestEvidence` 核对正文和待办阶段。列出或读到这个号都不判定正文是否写入，不解锁，也不重发。

AT 新发送若接纳后丢失终态，换 ID 仍拒绝 `REQUEST_OUTCOME_UNKNOWN`。仅当 `requiresReview:true` 且玩家核对原档后，可 `playAction({runtimeId,workId,sessionId,branchId,actionId:'request:acknowledge',payload:{requestId,expectedRevision,confirmed:true}})`，expectedRevision 取最新快照 revision。只解除后续新发送锁，不重发，原 ID 保留 unknown；错修订 `REVISION_STALE`，错对象 `PLAY_REQUEST_INVALID`。结算未结仍按原规则补算。

若人工核对的回包丢失，用原作品、存档、分支和发送号重新 `playRead`。仅当本支同号的普通发送已受理、已记下人工确认、已不在途且不再待核时，返回 `requestEvidence.reviewed:true`。原 `requestOutcome.state` 仍是 `unknown`。这个标记只证明人工确认已保存，不证明写楼或扣费；仍按原来的 `committed`、`turnId` 和待补阶段判断。没有标记不能推断已确认。补阶段、继承的楼与不带原号的查询不提供这个标记。

AT 的静态状态面板来源由同一次游玩快照的 `agentTavern.hudSource` 表示，与 `agentTavern.scope` 的五个身份字段及字符串 `revision` 一起核对。在当前生效的作品版本中，`pack.ui.hud` 有声明（包括只指定字段或标题）为 `declared`；没有声明但有状态字段为 `state`；其余为 `empty`。旧快照可缺该字段，不能看 HTML 标签、类名或有无旧模板猜来源；未知值拒绝。只展示本支本版本 `visualUi.surfaces` 中现有的静态 `hud`：声明面板可与原作模板并存，自动状态仅在不替换原作面板的原生作品上使用，空状态不另加面板。这个标记不授予脚本、联网、写入或额外读取能力。

客户端直连正式或试玩接口时，用 `boundAtHudSource(playSnapshot)` 取来源。只有当前存档、AT 提示、可视化数据的工作区、引擎、作品、档、分支齐全且一致，顶层身份和三处修订相符时才有值。缺失或错位不挂该面板，不影响读取既有正文。来源不能代替作品授权。

AT 快照有 `settlementPendingTurnId` 时，正文已经交付，客户端只对这一楼调用一次 `playRead({runtimeId,workId,sessionId,branchId,waitForSettlementTurnId})`。分支取原快照的 `memoryScope.branchId`；没有范围信息的旧快照保留原调用。只在仍显示原档、原支和原楼时应用结果，不追等新一楼。

若同一快照还有同值的 `optionsPendingTurnId`，说明状态和必要写入已完成，只剩平台推荐行动。玩家可以继续输入，不要求补算，不产生新的发送或重试。两项均指正在结算的助手楼，不能用面板后追加的旁白或注释替代。建议完成或失效后移除等待标记。原号的正文提交证据、状态与记忆错误仍各自生效；建议不能解除未决保护。

### ST Shell：变量提交授权与楼层回执

统一认证 RPC，service 为 `play`。`T={runtimeId:'sillytavern',workId}`。仅同进程 ST Shell 供应，外接底座不代签。

1. `readStMvuGrant(T)` 返回 `{card,capability:'mvu.submit_update',enabled,version}`；`card` 含 workspaceId/runtimeId/workId/cardRevision 与宿主源版本 sourceVersion，原样传回。默认沙盒开启时按单卡有效声明识别，关闭且无当前版显式授权时 version 为 null。换版不继承旧批准，重新判定声明。
2. 用户明确选择后，认证 POST `/desktop02-approval`，传 `{kind:'st-mvu',card,capability:'mvu.submit_update',allow,version}`，取一次性 `confirmation`。allow 为布尔，批准时 version 为 1（函数工具）或 2（正文与操作联合交付），撤销用 null。`decideStMvuGrant({...T,card,capability,allow,version,confirmation})` 返回同读取。决定独立于 UI 权限，绝不启用禁用的初值条目；只在卡声明且当轮命中时供应。决定后重新 `playRead`，不沿用旧会话投影。未确认、错能力或凭证不匹配 `ST_MVU_DENIED`，旧卡 `ST_MVU_CARD_STALE`，管理中 `SESSION_MANAGEMENT_BUSY`，格式错误 `RPH_02_INPUT`。
3. `playSubmit`/`playRead` 顶层 `messages[].variableUpdate?` 与旧嵌套回执同源，`{status:'applied'|'missing'|'failed',changes,issues?:string[],saveState:'saved'}`。issues 为原因码；failed 表示正文已保存但变量解析有误。发送被拒时看 `error.saveState`：`not-committed` 未提交（如 `ST_MVU_DELIVERY_INVALID` 联合交付不合法或 `ST_MVU_DENIED`），`saved` 已保存，`unknown` 未确定。无回执、状态缺失或未确定时按原 Q 核实，禁止盲重发。已成功的同 ID 重试 `REQUEST_ALREADY_COMMITTED`。

**怎样判断是否需要再发。** 数值错误本身不说明正文是否保存，也不代表缺权限。按原号查证；已保存正文的楼层如有数值失败，展示原因、已执行的改动次数及「仅修变量」的适用条件，不引导重生成整楼。计数是协议变更次数，不代表不同字段数。目标不存在、格式不对、规则冲突与授权拒绝分开；未确认、已调用但用量写入失败的情况先核对原档和服务记录，不凭错误码宣称未调用。原码和保存状态仍交给客户端，不回显模型原始内容或数值路径。

### ST Shell：提示模板同步骰池

仅宿主玩家界面使用认证 `play` RPC。骰池仅在该卡 EJS 可用时生效。默认沙盒开启且无拒绝时直接可用；关闭后仅打开 EJS 不授予骰池权限。`S={runtimeId:'sillytavern',workId,sessionId,branchId}` 取本档 `playRead`。

1. `readStRollPoolGrant(S)` → `{card,capability:'script.rollPool',enabled,version}`，默认沙盒关闭且未授权时为 `false/null`。`card` 是宿主绑定的 S 加 `workspaceId,cardRevision,sourceVersion,definitionRevision,worldbookRevision,scriptId:'ejs.prompt',digest`，摘要覆盖卡数据、规则与合并后的书。原样传回，换卡、换档、换分支或换书不继承。
2. 明确确认后 POST `/desktop02-approval`，传 `{kind:'st-roll-pool',card,capability:'script.rollPool',allow,version}`，批准 `true/1`，撤销 `false/null`。用返回的单次 `confirmation` 调 `decideStRollPoolGrant({...S,card,capability,allow,version,confirmation})`，返回同读取。决定只存本机，不授予脚本联网、事件或变量提交。冷开复核；仅当 EJS 仍获准时生效。
3. 不安装未授权的 `MvuHelper`，命中依赖它的模板报 `ST_EJS_RUNTIME`；审批不匹配或抽后撤权 `ST_ROLL_POOL_DENIED`，旧确认 `ST_ROLL_POOL_STALE`，错分支 `PLAY_SCOPE_INVALID`，无效审批 `DESKTOP_02_APPROVAL`，参数错误 `RPH_02_INPUT`。`messages[].rollPoolReceipts[swipeId][]` 含 `version,generationId,entryId,renderIndex,ordinal,pool,dice,requestId?`。重生成另开槽、切槽不重抽。断流或重放冲突用原 `requestId` 调 `playRead` 核实，不补抽。

### ST Shell：最新助手楼只修变量与撤销

认证 `/api/rph-0.2`，`service:'play'`、`method:'playAction'`，能力位 `capabilities.stVariableRepair`。只供宿主玩家界面调用，不注册到卡内脚本桥。没有模型调用、重生成或消息追加。未结、编辑或确认期间禁用。仅当当前快照有 `stShellState.variableRepair` 时提供修复：它含宿主签发的 `{messageId,swipeId,expectedRevision,operationId}`。消息 ID 是字符串，候选从 0 起，修订为数值；不要用楼号或顶层字符串 revision 替代。

```js
const { runtimeId, workId, sessionId, branchId } = view.memoryScope;
const route = { runtimeId, workId, sessionId, branchId };
const target = view.stShellState.variableRepair;
const fixed = await playAction({ ...route, actionId: 'st.variables.repair', requestId: target.operationId,
  payload: { ...target, patch: { kind: 'manual', edits: [{ path: ['bag', 'coins'], value: 8 }] } } });
const { messageId, swipeId, revision, undoToken } = fixed.variableReceipt;
// 只在用户点击撤销时调用，仍用该次修复回执上的数值修订。
const restored = await playAction({ ...route, actionId: 'st.variables.undo', requestId: crypto.randomUUID(),
  payload: { messageId, swipeId, expectedRevision: revision, undoToken } });
```

`patch` 严格四选一：[变量补丁契约](../../compatibility/st-compat/variable-repair.md)。`manual` 是 1–128 个现有同类型叶子的绝对值，逐路径检查 `state.edit`；`{kind:'block',text}` 是单个完整更新块；`{kind:'submit',version:1,tool_calls}` 是新调用 ID 的单个 `mvu_submit_update`；`{kind:'submit',version:2,operations}` 为联合协议操作数组。后三种从本楼结算前检查点替换整楼结算，旧档缺基线只能每候选手动纠偏一次。修复与撤销各按当前档检查 `variable.repair` 或 `variable.undo`，工具卡还须当前卡版本、候选签发、声明与 `mvu.submit_update` 版本同时相符；完整协议另验 `mvu.protocol` 与 schema。不得借手动输入绕过授权。

返回刷新后的游玩快照和 `variableReceipt:{status:'applied',revision,messageId,swipeId,operationId,variableUpdate,undoToken?}`。修复后 `messages.at(-1).variableUpdate` 含 `saveState:'saved'`、`changes`（协议计数）、`repair:{operationId,source,baseline:'current'|'settlement'|'legacy'}`。撤销恢复旧回执（原无则 receipt 中为 null），不返令牌。令牌只在本次响应交给发起界面，不入存档、提示或广播；切档、修订变化或重开即弃用。丢回执先 `playRead(route)` 核对末楼修复 ID、状态与修订，不换 ID 重投，读盘不能重建撤销权。两端应先核返回快照的引擎、作品、存档、分支，缺少绑定或不符时不应用快照。只有同一末楼、同一候选、同一操作号、修订已推进且修复回执为已保存、已应用，才提示成功。旧修订仍在不证明在途操作已失败。

错作用域 `PLAY_SCOPE_INVALID`，失效修订 `PLAY_ACTION_STALE`、错楼或候选 `ST_VARIABLE_REPAIR_TARGET`、格式/基线 `ST_VARIABLE_REPAIR_INPUT|ST_VARIABLE_REPAIR_BASELINE`、重放 `ST_VARIABLE_REPAIR_REPLAY|ST_MVU_TOOL_REPLAY`、撤销过期 `ST_VARIABLE_UNDO_STALE`。`ST_CAPABILITY_DENIED|ST_MVU_DENIED` 不降级；`ST_SESSION_BUSY|ST_SESSION_RETIRED|ST_SAVE_STALE|ST_COMMIT_UNCONFIRMED` 等待或重读核实。路径、块解析、schema、钩子错误保留[原错误码](../../compatibility/st-compat/variable-repair.md#失败处理)，不做部分提交。

### ST Shell：轻量进度

`play.playProgress({...Q,version})` 不传 openingId；首次 -1，之后传上次版本。仅原作品、会话、分支、请求均匹配且仍在途时返回 `{stage,version,elapsedMs,text?}`；阶段为 preparing/model/writing/settlement。text 为过滤协议后的临时正文（最多 16384 字符），版本相同省略；替换显示，不能落档。无匹配、取消、结束返回 null，格式错误 `RPH_02_INPUT`。断线、重启与终态仍只认 `play.playRead(Q)`。

当本轮采用的预设关闭「边生成边显示」（`generation.stream === false`）时，阶段和版本仍更新。变版的 `playProgress.text` 为空串，同版省略，`playRead` 不返回 `stShellState.temporaryNarrative`。开启或未设置时仍可预览。该选项只控制在途显示，不取消内部解析、中断保存或正式提交。

### ST Shell：中断后按原号核对

普通发送已调用模型，宿主确认因正文缺失或数值校验失败而整楼未提交时，保留原业务错误、`saveState:'not-committed'`。下列失败按本档本支原号 `playRead` 得到 `terminal/failed`、`committed:false` 及最近一笔的 `interruptedReply`：

- 普通首答已返回，但 ST 判定无可用正文（`ST_MODEL_RESPONSE`，包括单独返回工具或只回显其参数）：只取回玩家输入，`text` 为空，变量和剧情均不提交。不能把工具参数、流式预览或推理当作半稿。本条不改变联合交付、状态补问或未获模型回复的处理。
- 未签发或返回工具、未采用联合交付的内联更新：保留玩家输入与过滤协议后的可见半稿。
- 本次签发并收到唯一原生 `mvu_submit_update`（v1），路径、数值格式、运算或前置条件核验失败：只保留玩家输入，`text` 为空。工具伴文可能回显参数，不能把它当成可见剧情。该失败号此后只供核对，不允许同号补投。

玩家核对后可以另发新请求，可能另计费用。已提交的部分更新以原楼和数值修复入口为准。未签发工具、缺失或不合规的工具信封以及 v2 联合交付不因上述 v1 规则改变修正条件。旧档未记录的编号、未决请求不能据此推定失败。

本支仅保留最近中断的玩家稿与可见半稿，下一次普通发送成功后清空文字。清空或被新中断替换后，用同一档支的原 `requestId` 仍可读已确认的 `requestOutcome: { requestId, state: 'terminal', outcome: 'failed' | 'cancelled' }`，不再附带 `requestEvidence`。原号不可重发。旧记录只有防重复编号、进程退出前未落终态等情形仍为 `unknown`；正式提交凭据优先。终态不说明供应方是否计费。恢复稿的保存与读取见[中断回复实现](../st-interrupted-reply.mjs)。

续写（`message:continue`）和确认重生成（`message:confirm`）使用各自动作的 `requestId`，不是原回复或打开确认框的编号。若尚未进入存档写入且本次失败或取消回执已落盘，`playAction` 返回原错误和 `saveState:'not-committed'`。原回复保留；用动作原号 `playRead` 可核对 `failed` 或 `cancelled`，不会为该动作新建玩家草稿。`modelInvoked:true` 仍表示本次已调用模型，不能据未保存推定免费。写入结果未明、回执丢失或状态冲突时只按原号核对，不自动再生成。

### 作品库：按需读取封面

ST/AT 只读取作品摘要时传 `library.listWorks({runtimeId,includeCover:false})`，任何库大小都省略 `coverUrl`（包括用户生成的封面）。标题、内容统计、时间和可编辑状态不变。可见项再调用 `library.readCover({runtimeId,workId})` → `{runtimeId,workId,coverUrl:string|null}`，用户生成封面优先，无图为 null，已移除或不存在 `LIBRARY_WORK_NOT_FOUND`。

省略 `includeCover` 或传 `true` 时保留原策略：单引擎至多 40 作才内联，超过 40 作仍按需读取。该选项只供 ST/AT 使用，不改变其它引擎的列表。

### modelSettings：保留已知能力与发前偏好

只改供应商名称时，先查启动回执的 `modelSettingsMethods` 是否含 `renameProvider`。取 `read().value` 的目录修订和目标行的 `id`，调用 `modelSettings.renameProvider({providerId, name, expectedRevision})`。网关也接受 `{args:[{providerId, name, expectedRevision}]}`。只传这三项，不从显示目录重建模型配置。旧宿主没有该方法时，不用整份保存代替改名。

返回 `{ok:true,value:{revision}}`，其中 `revision` 是新的目录修订。重读时按原 ID 取 `providers[].title`。名称去掉两端空白后可以与其他供应商同名。改名只让目录和这一行的修订各增一；名称不变则返回原修订。地址、协议、凭据引用、推理参数、模型能力以及当前选择不变，不重新发现模型。目录修订过期，即使名称相同也报 `MODEL_SETTINGS_STALE`，先重读再由用户确认。供应商不存在报 `MODEL_PROVIDER_INVALID`；名称为空、不是字符串或夹带其他字段报 `MODEL_SETTINGS_INPUT`。

Windows 安装版、便携版与 Android 正式宿主在没有供应商目录和旧单站文件时，从空目录开始。先保存自己选定的地址和协议，再填密钥、读取模型、选择主模型。未选站时不推荐外部站点，不用残留的凭据引用推断地址；已有目录和旧单站文件按原优先级读取。Android 的本机凭据文件即使在空目录下也须能诊断损坏。独立开发根的历史参考目录不是发行预置。

正式产品中，更改模型服务地址不能把已保存的密钥一并带过去。换服务请新建供应商；确需改原供应商时，先明确清除原密钥，核实地址后另填新密钥。保留当前供应商、规范化后的完整地址和凭据引用时，可继续改名称、模型与协议，不要求重填。此规则同时适用于本机记住和本次会话，旧 `saveEndpoint` 入口相同。已配置的引用不能改绑给另一个供应商，新的供应商也不能共占另一个供应商的引用。冲突报 `MODEL_CREDENTIAL_BOUND`，整个目录和密钥保持原样，客户端不接着写密钥。地址切换时页面须移除旧输入框的待填密钥，不能把尚未提交的值当成用户已确认为新地址输入。独立注入的受信服务仍按各自凭据机制执行。

`discover(providerId)` 的 `value.models` 仍是模型 ID 字符串数组。要显示名称、上下文窗口、输出能力、识图与推理档，按供应商和模型 ID 对照 `read().value.providers[].modelDetails` 或 `readCatalog().value.groups[].models`，不从 ID 猜能力。同一供应商内，`addModels` 对已有 ID 仅更新明确给出的字段，单传 ID 或 `{id}` 不抹掉已知窗口。非旧版供应商重复发现只补没有声明的能力；旧版单接口仍按其目录替换约定。目录无效不写入。换地址、换供应商或整份 `saveProvider` 不借用上一份能力。

AT 平台行动建议在实际发出每笔请求前再次核对本机已保存的 `showActionChoices`。保存关闭、设置损坏或读失败时，尚未送出的建议按 `OPTIONS_NOT_REQUESTED` 结束，不记为模型调用，不影响主笔与结算。已经发出的请求仍按实际结果计量。旧设置从未指定该项时沿用原有规则。

### modelSettings：分项诊断

`diagnoseSaved({providerId})` 只做 GET /models；原 ok 表示 HTTP 连通，`value.modelCount` 有值才读到目录。`probeCapability({providerId,model,capability:'chat'|'stream'|'tools',confirmed:true})` 仅用户明确确认后发一个最小请求，可能计费，不执行工具、不改配置。回 `{providerId,model,capability,ok,latencyMs,code?}`，失败码 `MODEL_PROBE_UNAVAILABLE|MODEL_PROBE_INCONCLUSIVE|MODEL_PROBE_TIMEOUT|MODEL_PROBE_FAILED`，未确认 `MODEL_PROBE_CONFIRMATION_REQUIRED`，目录不允许 `AGENT_MODEL_REJECTED`，非法参数 `RPH_02_INPUT`。工具探测要求收到指定函数调用；失败不证明该模型永远不支持。

## Batch 2：正式宿主接口

除特别标出的 HTTP 路径，均经已认证 `POST /api/rph-0.2`，请求 `{instanceId,service,method,input}`，成功取 `value`，失败看 `error.code`。`bindingId` 取当前 `playOpen/playRead` 快照的 `archiveBinding.bindingId`，切档、切分支或重启后重取，失效 `PLAY_ARCHIVE_RETIRED`。

`bootstrap.read({})` 的 `capabilities` 增加 `playResearch,localPlugins,directPlayRecommendation,archiveAudit`。旧客户端严格检查档案方法枚举，校勘单独从 `archiveAudit` 发现，不追加到 `archiveBinding.methods`。

### 分步制卡：未批准就关了程序

在原工作区重新打开原项目。作者可以说「找回上次还没批准的开场，按原文再给我审核」。只有这个项目、这个工作副本版本还有一份未决定的内容时，本轮手动助手才有只读的 `read_review_copy({})`。工具不把内容当作者决定，不代替读当前稿、技术检查、生成新差异和作者再次批准。不会因重新进入项目主动发送模型请求。

已认证的项目会话可调用 `agents.readReviewCopy({sessionId})`。返回 `{copy:null}` 或 `{copy:{revision,summary,changes,status:'unapproved'}}`。会话在途、仍有待审提案或结果未明时先按原号处理。只保留分步项目里最后一次完整待审的内容，不保留审批令牌、旧提案号、技术检查凭据、自动权限和临时句柄。筛选世界书后只留新选择。拒绝后失效；已批准、手改、撤销、换版后以新修订为准。重开不从聊天、旧版临时文件或失败的生成猜测候选。无此记录的旧稿照常使用。

这份副本只为本机项目接续，放在项目问答同级目录，不进卡片、作品导出、正式档或系统提示。重开后请在下一次对话先处理上轮提案；一旦记录了后续对话或修订，旧内容就不能冒充这轮的未批准稿。分区工具只能取回原本就属于该区的候选。存放失败时保留原待审内容，标记 `reviewCopyUnavailable:true`，生成回包提示先处理再退出。记录损坏时不据此写稿或恢复旧审批，原项目及其他项目仍可使用。

### 已有作品：重开后继续改卡对话

当 capabilities.agentHarness.editChats 为 true 时，普通 ST、AT 作品的手动改卡可按对话接续。只读历史不调用模型，也不要求重建上次的助手进程。

- agents.readEditChats({runtimeId,workId,chatId?}) 只读本工作区、本作品，返回 {activeChatId,chats:[{chatId,title,revision,updatedAt}],chat}。不传 chatId 时打开最近主动发送的对话；新作品尚无已存对话时 activeChatId 与 chat 均为 null。指定失效的 chatId 不自动换成别的对话。只读选择不改顺序。
- chat 是 {chatId,revision,messages:[{requestId,role,text}],last:{requestId,phase,input}}。消息只含已交的一问一答。last.phase 为 completed、failed、cancelled 或 unknown；未完成的原输入在 last.input，不能自动填入覆盖新稿，不能把未批准内容当作已保存的修改。未知结果只按原号核查，不重投。
- 作者发送时，沿 agents.open 原入口为每个对话分别取得 sessionId。agents.run 增加 editChat:{chatId,expectedRevision}，messages 只传本次一条非空 user 输入。新对话期望修订 0，随后用已读取的整数修订。当前会话的工具、权限和附件仍按本次选择核验；既往消息只用于理解意图，不还原旧授权或审批。换进程可用新 sessionId 接续原 chatId；不同 chatId 不能共用同一运行中助手。
- 作者切回已保存的对话时，用 `agents.listInteractions({editChat:{runtimeId,workId,chatId},status?})` 取回该段的追问和原答；用同一 `editChat` 和这段里原有的 `interactionId` 调 `submitInteractionAnswer({editChat,interactionId,answers})` 或 `cancelInteraction({editChat,interactionId,reason?})`。三个入口返回值与会话方式相同。无需先运行助手，不能混传 sessionId；尚未发送的新段没有历史问题。换段后弃掉上一段迟到的展示结果，不得从作品最近会话借题或代答。
- 追问、答复和跳过状态存入原段，不改变文字、排序或修订；跨进程续改只带回本段已答与跳过状态，答题不触发生成、批准、权限恢复或再次发送。旧版未绑定到原段的会话问答仍保留原件，不根据题文或最近会话猜配。非改卡的问答继续使用原 sessionId。
- 宿主在派发前按作品原子登记请求号和原输入，终态落盘后在 run 与 readRun 的回执附 editChat:{chatId,revision}。同作品已登记的原号拒绝复投（AGENT_REQUEST_DUPLICATE）；过期修订或会话错位报 AGENT_CHAT_STALE；未决报 AGENT_CHAT_UNRESOLVED。断连、关页或完成写入失去回执时，先读取原对话核对 requestId 和 phase。旧接口、分步项目与通用助手不自动保存为改卡对话。

改卡对话属于本机工坊私有资料，随整库备份恢复，不写进作品导出、正式游玩档或分享材料。待审提案的找回和批准仍按下节单独进行。

### 已有作品：重新审阅局部修改

正式装配在 `capabilities.agentHarness.editReview` 为 true 时，已认证的 ST、AT 改卡会话使用下列接口。所有操作只认当前会话绑定的作品；交给前端的副本编号不能作审批票。不要在作者不知情时把其中的内容交给模型。

- `agents.readReviewCopy({sessionId})` 返回 `{copy:null}` 或 `{copy:{kind:'edit',status:'unapproved',revision,summary,groups:[{copyId,summary,targetScope,diff}]}}`。每组按现有审批差异展示。只读，不改变活动会话；分步新建项目仍返回上节的 changes，不混读。
- 用户明确选择一组后调用 `agents.recoverEditReview({sessionId,copyId,action:'reopen'})`，返回 `{status:'awaiting_confirmation',proposalId,revision,diff}`。沿用 pendingProposals 和新的 approve / reject 流程，重新取待审列表。重复点同组只取本会话现有待审；刷新后显式接手会使上一会话中该组的旧票失效。选择 `action:'dismiss'` 仅撤下该组，返回 `{status:'dismissed'}`。两种操作都不调用模型、不采纳、不写作品。回执丢失先读该组和本会话待审，不自动重发。
- 同作仍在执行、原请求未决，先按原号核实。失效返回 AGENT_DRAFT_CHANGED；技术检查未通过须先核对原稿，不沿用旧凭据。副本文件损坏返回 AGENT_REVIEW_STORAGE；提案标记 reviewCopyUnavailable 时请在当前页处理后再退出。没有可追溯记录的旧版本不补猜。

### 已有 ST、AT 作品：世界书缩减须单独确认

以实际差异为准。待审列表和重新审阅的组若有 `worldbookReduction:{beforeCount:30,afterCount:0}`，明确展示原条数、拟保存条数和差异，禁止批量代批。作者单独同意本组删减后才调用 `agents.approve({sessionId,proposalId,worldbookReduction:{beforeCount:30,afterCount:0}})`；只在确认时附该字段。公共桥两步均绑定同一组、同一计数和本次确认。缺值、错值或保存时实际减少不符，拒绝写入；`AGENT_WORLDBOOK_REDUCTION` 时保留待审组，重新核对或拒绝。普通修改不加字段。自动写稿亦须停下审阅删减的组，模型和旧批准票不能替代作者确认。

条数按可编辑的世界书计算，AT 的兼容原件另核减少量，停用不等于删除原文。原有手工编辑、版本回退和分步新建项目协议不变。审批返回新稿修订，不更新已采用作品或存档。

ST 已有卡经普通字段工具提交 `worldbook:{operation,entries}` 时，按原操作合并后再做差异、分组与核准，不能把一批新增内容视为整本替换。`read_card` 返回的 `summaryOnly:true` 目录不能作为世界书写回；请用 `read_worldbook_entries` 查正文，以 `propose_worldbook_batch` 增补或局改。

### 离开工坊与关闭助手

通过 `agents.open` 自己打开的会话用 `agents.close({sessionId})` 关闭。工坊项目创建或恢复的助手会话由项目管理；对它调用通用关闭返回 `CREATOR_PROJECT_SESSION_ACTIVE`，保留当前会话和待审提案。停止生成用原会话、原请求号调用 `agents.stopRun`。换页不关闭项目；返回时用 `authorWorkbenchGetState({projectId})` 和 `readOpeningGuide({projectId})` 读当前状态和待审项。

在工坊助手会话，`agents.pendingProposals` 同时返回 `busy`（运行、审批、自动制作或关停尚未结束）和 `blocked`（存在未决结果）。角色卡项目的 `authorWorkbenchGetState` 顶层和 `readOpeningGuide` 的 `guide` 同样返回这两个状态，并计入项目自己的在途操作。`drafted` 或提案非空只代表有候选；任一状态为真时可以查看差异，不能据此确认、退回、再发或再次开始自动制作。有原号时按 `readRun` 查询；停止要等同号排空再刷新提案，不根据列表推测原号。旧会话结束后不继承审批权。

仅在作者明确关闭项目时调用工坊的 `closeAuthorWorkbench({projectId,checkpoint})`。已关闭的项目不再列入可继续的草稿。服务重启后，未关闭的引导项目按原项目号取新会话、已保存版本和对话，旧审批不会复活。项目的关闭与恢复见[引导工坊实现](../rph-0.2-draft-workshop.mjs)。

### 游玩联网

`webResearch.saveSettings({enabled?,allowWorkshop?,allowPlayDefault?,antiSpoilerMode?})` 前三项默认 false，防剧透默认 true；通用助手和工坊共用 allowWorkshop。`grantWork({runtimeId,workId,allowed:true|false|null})` 单卡覆盖游玩默认，null 撤回覆盖。均返回更新后的设置。`testSearch` 仅设置诊断，不签发游玩回执。

`webResearch.playSearch({bindingId,query,maxResults?,domainHint?})`、`playFetch({bindingId,url,maxChars?})` 仅按需执行，回 `{receiptId,citations,sourceUrl,title,excerpt,cached,results?,trust:'untrusted',executable:false,writable:false,...}`。`verifyPlayReceipt({bindingId,result})` 传完整结果，回 `{scope:{runtimeId,workId,sessionId,genre},citations}`，仅信返回的来源，进程内最近 100 条，过期、跨档、篡改或撤权不可用。`WEB_DISABLED|WEB_PERMISSION|WEB_SPOILER_GUARD|WEB_INPUT|WEB_NO_SOURCES|WEB_RECEIPT_INVALID`。宿主 `researchGenreFor({runtimeId,workId})` 同步返回 general/mystery/suspense，默认登记 lantern-inn 为 mystery、midnight-line 为 suspense、apocalypse-edge-v3 为 general；未登记类型闭锁。AT 写手按权限获得 web_search/web_fetch；其他引擎经当前档案按需查证。外部材料不执行、不回写。

### 外置多锚点

`/api/rph-0.2/lw-package/` 下 POST `inspect`（octet-stream）取 `stageId,inspect.packageRevision`，POST `install` JSON `{stageId,expectedRevision}` 回 `workId,title,packageRevision`，GET `anchors?workId=…` 回 `anchors[].{anchorId,historyId,label,openingId,openingMinuteOfDay,roles:[{actorId,name}]}`，POST `open` `{workId,anchorId,actorId:null|角色ID}` 回 `snapshot`；需档案绑定时用返回的 workId、sessionId 与 `runtimeId:cooperative-rp-runtime` 调 `play.playRead`。这些端点成功字段直接在 ok 同级。宿主启动选项 `lwAnchorApproval` 只接可信发行端 `exportDossierAnchors` 的 approval；仅该修订可替换内置同 ID，须先关闭活跃存档。撤配置冷启恢复内置，外置档需恢复原授权再开。冲突 `LW_WORK_CONFLICT|LW_INSTALL_BUSY|LW_ANCHOR_INVALID`，冷启异常 GET `issues`。图片只由宿主批准，设备仅声明 images/presentation/panel/collections，按当前场景租用；前端不可传 anchorImages。`play.playFork({runtimeId,workId,sessionId,branchId,openingId,packageRevision,cycle,collectionsSeq,fromTurnNumber,targetBranchId})` 其中 openingId 取 `opening.id`，packageRevision、cycle、collectionsSeq 取 `stage`，branchId 取快照顶层。使用同一快照的切点，回新分支快照。

### 本地插件

本地插件暂停与逐项授权是两件事。有 `capabilities.localPluginExecution` 时，页面进入、重新聚焦或丢失回执先用 `localPlugins.readExecution({}) → {enabled,revision}` 读本资料库的实际运行状态。用户切换才调用 `localPlugins.setExecution({enabled,expectedRevision})`，收到同形回执后再更新显示。未设置过默认开启。两端共享同一资料库时服从同一版本，不能用设备偏好替代真实状态。版本冲突 `PLUGIN_EXECUTION_CHANGED`，回读后让用户决定，不自动重发。运行记录不可读时 `PLUGIN_EXECUTION_STORAGE`，本地插件保持暂停，原文件保留，其他功能仍可启动。

暂停等待已进入市场的调用完成，然后阻止新的本地插件执行和启用（`PLUGIN_EXECUTION_PAUSED`）。翻译和配乐不再由插件处理；不发送插件提示片段，不改写消息，清除当前插件变量投影。不撤销已经授予的逐项权限，不修改已存正文，也不能撤回已发出的请求或替代外部服务开关。仍可查看、安装为停用、撤权和卸载。重新开启不替任何插件授权，已撤销者不会复活。安全启动、宿主未提供总开关或无权限时不可从页面自行启用。

暂停本地插件、停用或卸载翻译时，已获准选段但尚未完成的翻译也结束。宿主中止正在等待的连接，不再发送余下的段落、消息或预览字段；未完成的请求保留原文（`status:disabled`），迟到结果不能显示或写入缓存。操作回执前排空已开始的本地缓存提交。重新开启只允许新请求，不会恢复旧任务；原有已完成的缓存不因此清除。停用其他插件不打断翻译。已发出的内容不能收回，不能由中止推断费用。

翻译和场景配乐各有两个独立状态。`translation.setFlag({translation:'on'|'off'})` 与 `sceneAudio.setFlag({sceneAudio:'on'|'off'})` 只设置功能开关，不安装、授权或停用本地插件。开关返回 `on` 不说明插件已经可用。先按实际库存核对安装和权限，再看翻译服务配置或本地曲库。开关入参被拒时，原设置及插件库存均不变。

仅当 `capabilities.bundledPlugins === true` 时，`localPlugins.listBundled({})` 列出随包提供的翻译和场景配乐来源，按顺序返回 `{id,name,version,permissions,capabilities}` 或该项的 `{id,code:'PLUGIN_BUNDLED_UNAVAILABLE'}`。来源不是已安装库存；另读 `listPublic({})`。同 ID 已存在时不覆盖，也不据 ID 宣称它是随包原件。

用户选择安装一项后，调用 `localPlugins.installBundled({id})`，ID 仅 `translation` 或 `scene-audio`。安装后为 `disabled`。再向用户展示实际安装回执中的权限，得到单独确认后才可按下文启用。丢回执先查库存，不重发安装或启用。框架关闭、恢复安全模式或注入外部市场时，不公告随包入口。

浏览器及 Android WebView：仅当 `capabilities.localPlugins` 为真，使用当前实例同源会话 `POST /api/rph-0.2/local-plugins/install-zip`，`Content-Type: application/octet-stream` 或 `application/zip`。原始请求体直接传文件选择器的单个 `File`（`fetch(url,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/octet-stream'},body:file})`）。不传路径、URI、JSON、表单、文件名或 base64。一次请求完成安装，不提供可重放的暂存令牌。每实例同时收一个，接收限时 120 秒，最多 67,108,864 字节；中断、过期、安装结束清理上传，异常退出遗留由下次独占启动回收。市场自己的失败隔离副本按原规则保留。

成功 HTTP 200 `{ok:true,value:{id,name,version,status:'disabled',permissions,capabilities,review}}`；展示后按下文单独确认启用。失败 `{ok:false,error:{code}}`：401/403 `AUTH_REQUIRED`，404 `PLUGIN_UNAVAILABLE`，405 `PLUGIN_POST_REQUIRED`，415 `PLUGIN_ZIP_TYPE`，413 `ZIP_LIMIT`，408 `PLUGIN_UPLOAD_TIMEOUT`，409 `PLUGIN_UPLOAD_BUSY|PLUGIN_MARKET_CONFLICT`，400 `ZIP_MAGIC|ZIP_PATH|ZIP_STRUCTURE` 等 `ZIP_*` / `PLUGIN_*`。断线、未收回执或 `PLUGIN_OPERATION_FAILED` 先 `listPublic({})` 核实，不自动重传或启用。

`localPlugins.install({source})` 仅本地绝对目录或 ZIP，默认停用。`listPublic({})` 返回无路径行数组，含 `id,name,version,status,permissions,capabilities,review`（损坏时 `id,status,code`）。`review.entrySha256` 是入口脚本原始字节的 SHA-256（64 位小写十六进制）。清单或入口内容变化须重新确认；缺摘要的旧授权不自动补签。展示权限和影响后 `enable({id,review})` 原样提交；`disable({id})` 停用。三种写入均回公开行。`uninstall({id})` 回 `{id,status:'uninstalled'}`，归档库存副本。错误 `PLUGIN_PACKAGE_PATH|PLUGIN_MARKET_CONFLICT|PLUGIN_REVIEW_REQUIRED|PLUGIN_REVIEW_CHANGED|PLUGIN_ENABLE_FAILED|PLUGIN_OPERATION_FAILED`。仅 `capabilities.localPlugins` 为真时可用。

### 直玩推荐

正式预检与直玩建议对普通导入作品优先推荐 ST，保留原作玩法。即使世界书很大，也不据此替玩家选 AT。AT 作为可选的增强 Beta，查阅与结算可能产生额外调用。推荐不覆盖玩家已明确选择的引擎、已有档或 AT 原生包。

**普通外卡：按原作更新变量（仅 AT，可不选）。** 看到初始背包数不等于允许这张卡的回复改动背包。选择后，作者的有效指令可以更新原作声明范围内的状态；同一根有原作指令时，AT 不再重复补算。没有指令时不会凭显示文字补造动作。不勾选或明确拒绝保留轻量导入。此选择只影响新导入的作品，不改旧档，不开启脚本、联网、公式、记忆或其他权限。

- 普通卡预检仍可推荐 ST。接有 AT 的实例用同一份来源试编译，不登记作品。没有可用字段时省略 `atAuthorState`，编译受阻时可回 `{available:false,code}`；均不提供勾选，仍可使用原导入路径。可选时例为 `atAuthorState:{available:true,protocol:'MVU',openingIndices:[1],groupOpeningIndices:[],review:{importId,proof}}`。协议为 `MVU` 或 `merge`，两组下标分别从 0 起；例中只有第 2 个普通开场有声明。显示范围不含变量值。不要从推荐特征、正则或文字猜测。
- 双端保留 `item.preflight = await inspectDirectPlay(api, file)`。仅在当前选择 AT 且 `item.preflight.atAuthorState?.available === true` 时显示选项，默认关闭。确认时设 `item.atAuthorStateConfirmation = item.preflight.atAuthorState`（原对象）；取消、换文件、换引擎、换配套材料、重做预检时删除确认。批量逐项处理，不克隆预检对象。`importCardOnce` / `importCardQueue` 处理原文件和这次选择；提交后先核回执，不能用勾选状态判定已启用。
- 仅勾选时公共客户端在普通导入加 `authorState:{enabled:true},atAuthorStateReview:{importId,proof}`。核对当前实例、格式、来源（JSON 为提交的解析对象，PNG/CHARX 为原字节）、导入号与 AT 目标。不能另配来源、混用原生备份确认或跨作品复用。`CARD_AUTHOR_STATE_REVIEW` 表示需重新核对原文件，不能自动改为未授权方式导入。显式传入 `authorState` 的既有直接调用不改变。
- 普通 AT 导入 `committed` 及同号 `read` 的 `atAuthorState` 来自本次实际登记版本，例：`{enabled:true,protocol:'MVU',openingIndices:[1],groupOpeningIndices:[]}` 或 `{enabled:false}`。旧回执、省略和 `pending-library` 不能证明已启用。勾选后丢回执，仅按预检的 `importId` 核对同号同作，未核清保留队列项，不另建。查回只说明本次导入；以后改版按当前版本及所选存档重新核对。

工坊的 AT 作品备份用同一 `card-import` 路由。预检认标准 `agent-tavern-card/v1` JSON、PNG 及历史 `agent-tavern-pack/v1` 裸 JSON、仅以 `chara` 保存裸包的旧 PNG。预检回 `runtimeId:'agent-tavern'`、`nativeCard:true`、预览与需要重新核对的 `requiredConfirmations`；导入须显选 Agent-Tavern，不从原作的转换来源倒推当前格式。每次重导是一个新作品，不覆盖原作或续接旧档，原书、开场、作者规则和封面以该文件为准。多份冲突卡体报 `CARD_PAYLOAD_CONFLICT`，不按顺序猜测，也不把原生包再过一次 ST 映射。

备份不携带此设备的授权。已启用的原状态协议需本次明确 `authorState:{enabled:true}`，工作台触发语义需本次确认相同的 `workshopSemantics`；未确认拒绝导入，不降级。公式和归属规则须从原卡重新预览并确认，单卡导入不接受旧批准或从文件自批（`AT_RULES_APPROVAL`）。原生包不接收额外的配套书或来源替换。远程资源、脚本和模型能力按新作品重新判定。

双端 `inspectDirectPlay(api, file)` 对原生备份另回 `nativeCard:true`、`requiredConfirmations` 和按需的 `workshopSemantics`。原结果存入 `item.preflight`。只有作者对这份文件逐项确认后，才在同一队列项放入 `item.atBackupConfirmation`（仅含已确认项，如 `{authorState:true, workshopSemantics:true}`），再调 `importCardOnce(api, item, 'agent-tavern')`。换文件、重新预检或切引擎需清空选择。未提出的项不传；遇 `sourceRules` 只能从原卡重新核对，不显示为可勾选项。原文件没有待确认项时沿用普通导入。

`cardUpgrade.recommendDirectPlay({card})` 或 `POST /api/rph-0.2/card-import` `{instanceId,method:'preflight',input:{format:'json',payload}}`（png/charx 用 base64 替换 payload）。回 `{runtimeId,features:{interactive,dynamicState,scripts,worldbookEntries},reason,compatibility,preview}`。不落盘、不改 `analyze` 的改造建议；实际 import 仍由玩家选 runtimeId。输入错误 `CARD_IMPORT_INPUT|CARD_UPGRADE_INVALID_INPUT`。

JSON、PNG 和 CHARX 共用宿主解码后的原卡。客户端 `inspectDirectPlay` 成功时透传 `preview`，旧宿主可缺省。预览含 `title`、`author`、`description`、`tags`（字符串数组）、`worldbookEntries`、`regexCount`、`openingCount`。简介取 description 或 synopsis 的可见文字，去掉内嵌数据后最多 3000 个 Unicode 码点。缺作者或简介时为空字符串。条目和正则统计包含停用项，推荐的 `features.worldbookEntries` 仍只计启用项。开场数按非空首句和备选开场合计。全部文字仅作纯文本展示，不加载资源，不改变原卡。

### 记忆校勘

`archive.auditArchive({bindingId,args:[{}]})` 只读，回 `{auditId,checked,sourceProof,issues,repaired:[]}`。展示后仅用户确认时发 `{bindingId,args:[{repair:true,confirmed:true,auditId}]}`，返回同一检查结构与实际 repaired，不复用 auditId。`MEMORY_ARCHIVE_CONFIRMATION_REQUIRED|MEMORY_ARCHIVE_AUDIT_STALE|MEMORY_ARCHIVE_ACCESS` 时重读。缺绑定或参数数量错误 `RPH_02_INPUT`；多传作用域等字段 `HOST_02_INPUT`。只使用宿主档案上下文，不收前端来源列表、分页或角色授权；`sourceProof:'unavailable'` 不能判断删源。校勘不裁定剧情真伪，不删除合理误会。

### requestInspector：同岗位请求对比

认证网关 `/api/rph-0.2`，`service:'requestInspector'`，查看能力位 `capabilities.requestInspector`，对比另看 `capabilities.requestInspectorDiff`。`card={runtimeId,workId,sessionId,branchId}` 原样取当前快照的 `memoryScope` 四字段，LW 不用展示分支代替含开局的记忆分支。`start({card})` 后只记录该作用域新请求；`list({card})` 返回 `{enabled,calls}`，按发出顺序排列。`read({card,callId})` 仍只读脱敏后的 `{json}`。`stop({card})` 同时清除本档本分支记录。记录仅驻内存，全局最多 64 条、正文共 16 MiB；超大请求只保留摘要。

`diff({card,callId,previousCallId?})` 以 callId 为当前物理请求；默认向前找上一个不同轮次、同岗位、同演员、同阶段和相同尝试序号的请求。也可明确选择更早的一条，不能跨作用域或改写匹配条件。`calls[].lane` 为 `{scene,role,actorId,phase,kind,toolRound,emptyResponseRetry,httpRetryCount}` 或 null；kind 为 `base`、`tool`、`empty-retry`、`http-retry`，重试保留原工具轮号。演员缺 ID、轮次或岗位阶段缺失时不推测。跨模型、供应商或协议仍可对照，分别标明变化。

- 结果 `{previousCallId,callId,lane,route,tokens,firstDifference,added,removed,partial,images}`。`route` 含 `before/after:{provider,api,model}` 与 `providerChanged/apiChanged/modelChanged`。`tokens.inputTokens/outputTokens/cacheReadTokens` 各为 `{before,after,delta}`，delta 为当前减前次。输入为含缓存的提示总量，缓存读数仅用供应商报告；未报告为 null，对应差值也为 null。
- `firstDifference` 为 null 或 `{field,byteOffset}`：图片占位后的请求 JSON，UTF-8 字节从 0 计，非公开字段名用 `*`。`images:{before,after}` 为省略图片数。此位置不是服务端分词或缓存失效原因，图片内容相同与否不可判定。
- `added/removed` 各为 `{count,items:[{role,text}]}`，比较同角色的非空文本行并保留重复次数，顺序变化看首差；每侧至多展示 8 条、每条 96 个字符。每请求最多分析 4096 段，`partial:true` 表示扫描未覆盖全文，计数仅指扫描范围。工具定义、参数与控制字段不作为正文段落。摘要仅作纯文本显示。
- `ENGINE_TRACE_MISSING` 已清除、已淘汰或不在当前作用域；`ENGINE_TRACE_NOT_COMPARABLE` 缺少完整岗位身份、手选顺序或维度不符；`ENGINE_TRACE_NO_PREVIOUS` 没有更早可比轮次；`ENGINE_TRACE_OVERSIZED` 命中的任一正文未保留。不跳过超限请求冒充相邻对比。沿用 usage 授权，不接受前端提供的请求体或用量。

### AT 会话用量与分支

`contextInsight.readSession({runtimeId:'agent-tavern',scene:'at',workId,sessionId,branchId?})` 优先传快照 `memoryScope.branchId`。正式 AT 存档省略分支或传 `main` 表示该档当前分支；回执 `scope.branchId` 为实际值。显式分支精确查询，不合并其他档或分支。`latest` 与 `timeline` 按模型调用记录，`promptTokens` 含 `cachedTokens`；未上报完整用量不估算。`contextInsight.readSevenDay({runtimeId:'agent-tavern'})` 的 `totals` 跨会话累计，每次流式调用只计一次。

### LW 主笔拒签与续跑

作品包 `play.playSubmit` 发生 `LW_PRIVATE_SPEECH_MISSING` 等主笔拒签且断点写入成功时，错误带 `lwInputUncommitted:true` 和 `lwRecovery:{id,turnNumber,stage:'narrator',code,completed:{host?,actor?,arbiter?}}`。`completed` 是各岗位已保存结果数，不含密语或角色底稿。保留原输入并立即 `play.playRead({runtimeId,workId,sessionId,branchId,openingId,requestId})` 刷新，冷开仍可取回快照 `lwRecovery`。当前断点匹配该失败请求时回 `requestOutcome:{requestId,state:'terminal',outcome:'failed'}`，带分支时另回 `requestEvidence:{committed:false,pendingStage:'narrator'}`；不按同档其他请求推断结果。

玩家确认后用新 `requestId`、原输入和配置提交 `play.playSubmit({...原参数,requestId,lwRecoveryId:lwRecovery.id})`，复用已完成岗位，重新核账，只补主笔；成功才落楼，随后正常跑场记。`LW_RECOVERY_STALE` 先重读原档，`LW_RECOVERY_CONTEXT_CHANGED` 恢复原配置。已交付楼层的正文重写失败不生成新楼续跑点。

### JSON 卡外挂世界书回执

玩家导入 ST 的 v2/v3 JSON 角色卡时，可给**这张卡**选一本配套 JSON 书。只在确认导入时随卡提交；预检不带书。不选书时仍按下方原流程导入。此操作只建立新作品，不覆盖已有书、不更改旧档或全局配置。

- 双端队列把文件选择器返回的单个 File 放到当前项 `item.stWorldbookFile`，用原来的 `importCardOnce(api,item,'sillytavern')`。切换引擎或换卡前先解除选书；进入提交或待核实状态后锁住该项，仍用原回执核对，不能重新导入。生态客户端等价入口为 `cardImport.importFile(cardFile,{runtimeId:'sillytavern',stWorldbookFile:bookFile})`。
- 请求 `{instanceId,method:'import',input:{format:'json',runtimeId:'sillytavern',payload,stWorldbook:{id:'港湾.json',base64}}}`。文件名不含路径，base64 为原始 UTF-8 JSON 文件字节的编码；不传来源目录。卡中已有书或非空书头、文件名与卡声明不符、混选其他来源，返回 `CARD_WORLDBOOK_CONFLICT`。格式、内容或条目身份不合条件，返回 `CARD_WORLDBOOK_INVALID`。请保留选择供作者核对，不能去掉附件自动再试。
- 成功与读回均带 `stWorldbook:{id:'港湾.json',entryCount:34}`，表示导入时保存了 34 条，不表示本轮触发了 34 条。附件的 `entries` 可用非空卡内数组（每条 `id` 是唯一的安全整数），或 ST 独立书的非空对象（数字键与条目非负安全整数 `uid` 逐项相符，允许 0 和跳号）。独立书按原号转为卡内条目，导出的是带书整卡。[支持的字段与冲突处理](../../../docs/st-selected-worldbook.md)。

`POST /api/rph-0.2/card-import`，`{instanceId,method:'import',input:{format:'json',runtimeId,payload}}`。以回执 `{importId,runtimeId,workId,title,status:'committed',importWarnings?}` 为准。缺少 `extensions.world` 配套书时，`importWarnings[]` 返回 `{code:'CARD_WORLDBOOK_MISSING',name,file,source:'extensions.world',required:false,message}`，`name` 是不含 `.json` 后缀的书名，`file` 是声明的相对文件名。ST 提示本次未随卡导入，不代表其他已配置的世界书不可用。AT 可在导入时另传 `files:[{id,base64}]`，`id` 精确匹配 `file`；明确要求的附件缺失时请求失败，错误码同上，不返回成功回执。

`method:'read',input:{importId}` 可重读回执。`committed` 仅表示入库；`pending-library` 不能开玩。展示缺书提示，玩家确认后用回执的 `runtimeId,workId` 调 `play.playOpen({runtimeId,workId,intent:'new'})`，核对返回作品和新 `sessionId` 后再切页，不能用旧活动卡或标题推断。

### LW 会话叙事视角

仅正式 `lw-work/v1` 的 `living` 存档。认证 `POST /api/rph-0.2`，`service:'play'`。取当前快照 `Q={runtimeId:'cooperative-rp-runtime',workId,sessionId,branchId,openingId:opening.id}`，用故事分支 `branchId`，不用记忆档案的复合键。接口仅供宿主设置页使用，不向作品脚本授权。

- `getNarrationMode(Q)` 读取；`setNarrationMode({...Q,narrationMode:'limited'|'dramatic'|null})` 设置限知、戏剧旁白或恢复跟随作品。两者均回 `{...Q,narrationMode:'limited'|'dramatic'}`，值为当前生效视角。原始 `playOpen/playRead` 快照也带 `narrationMode`。回执丢失时重读，不用开档参数回填默认值。
- 选择保存在该会话的当前开局，分叉共享，冷开沿用。只影响后续新楼，旧楼重写按原视角。`LW_RECOVERY_CONTEXT_CHANGED` 先续完未提交的前景；`TURN_BUSY` 等待当前操作；`LW_TURN_MISMATCH` 重取分支和开局；`LW_SESSION_INVALID` 重选存档；`PLAY_OPERATION_UNSUPPORTED` 表示非正式 living 作品包。非法视角 `LW_WORK_INVALID`，缺参 `RPH_02_INPUT`，越界字段 `HOST_02_INPUT`。

## v1.1 草案：离线救援与 LW 单档迁移

`packages/archive-transfer/index.mjs` 是受信本机模块，不注册 HTTP 路由。关闭宿主后使用，`dataRoot` 为已有独立数据目录，`file` 是用户选定的库外文件。`node packages/archive-transfer/cli.mjs <操作> <参数.json>` 与下列同名方法一致。输出包未加密；SHA-256 检查传输完整性，不能鉴别作者，限本人可信备份。

- `exportSession({dataRoot,file,workspaceId,workId,sessionId,openingId,packageRevision})`：按已安装作品提供的修订和开局定位一个 LW 标准档。`packageRevision` 取本机 `stage.packageRevision`，不是从入包清单回填；同名开局另传本机 `openings:[{id}]` 全表。包含原生 SQLite 全分支、倒排、该档五维统一记忆及消息附件。不带作品本身。`preflightSession` 传入目标端同形参数，核对作品修订指纹、文件、分支与目标冲突，返回 `conflict,branches,current,choices`。源、目标 workspaceId 可不同。同一会话有多个开局库时拒绝单档操作（`TRANSFER_MULTI_OPENING`），改用整库备份。未结前景或底本不一致不提供合支。
- `importSession({...参数,strategy?})`：已有目标不指定策略报 `TRANSFER_CONFLICT`。`keep-both-branch` 让原活动分支留在前台，导入整棵树并返回 `branchMap`；现有媒体按消息而非分支绑定，同键不同内容另存 `mediaConflictFile`，不抢占原图。`replace-with-pre-snapshot` 先封存受影响原件，替换本档及其记忆、媒体，不覆盖邻档。`snapshotId` 用于回滚。
- `backupLibrary({dataRoot,file})` / `restoreLibrary({dataRoot,file,confirm:true})`：恢复受管数据域，清除这些域内备份后新增的文件，先做本机快照。模型供应商、凭据、授权、第三方可执行插件、运行日志和临时文件不随包，不覆盖本机对应配置。恢复后的 `stCompat.trustCardUi` 关闭，需在新设备重新启用。路径策略见 `bundle.mjs`；疑似混有凭据的业务内容报 `TRANSFER_SECRET`，须由用户另行清理。`TRANSFER_BUSY` 请先关闭宿主，`TRANSFER_INTEGRITY` 请重新传输，`TRANSFER_WORK` 请核对安装版本。
- `rollbackSnapshot({dataRoot,snapshotId,confirm:true})`：先检查恢复后文件未被再次修改；不符报 `TRANSFER_STALE`。写盘失败自动恢复；进程意外中断在下一次离线操作时恢复未完成事务。`prepareSafeMode({dataRoot,pluginFailure?,force?})` 在启动前调用；返回 `safeMode,reasons,bootstrapOptions,quarantined`，将 `bootstrapOptions` 传给可信启动器。坏配置原件隔离，坏插件不装载，运行时失败可由启动器传 `pluginFailure:true` 标记。修复后 `clearSafeMode({dataRoot,confirm:true})` 清除标记，再检查后启动。

## 工具循环与补权回执（v1.1）

- ST_CONTEXT_BUDGET_EXCEEDED、ST_PRESET_INPUT_SLOT 分别说明这轮材料放不下、附图缺少唯一聊天位置。只有 modelInvoked:false 且 saveState:not-committed、无提交或未知证据，才能提示未发出；否则先查原号，不引导重复发送。错误说明不带提示词、文件或上游原文。

- `play.playSubmit` / `play.submit` 及 `play.playAction`：ST、AT 失败返回 `error.modelInvoked:boolean`，表示本请求是否已进入模型发送边界，不是扣费证明。只有明确 `false`、`saveState:'not-committed'` 且无未决/冲突的权限拒绝才可原位补权。AT 失败终态的 `playRead` 带原 `branchId` 和 `requestId` 时，在 `requestEvidence` 读 `modelInvoked`、`saveState`（旧档可缺）；`requestOutcome.error` 仍仅含 `code/message/retryable`。AT 终态 ID 不重用；`true`、字段缺失、断线或 `unknown` 一律先按原 ID `playRead` 核实，不自动重发。
- 同一工具/提案无新证据连续两次同类失败返回 `AGENT_TOOL_BLOCKED` 和 `error.blocker:{tool,errorCode,attempts:2,nextStep:'review'}`，交给用户处理。权限拒绝、结果未知不自动重试。AT 连续重复查书而无新增材料时结束查阅、进入无工具正文轮。

## 工坊技术差量（v1.1）

新建与已有卡的脚本、正则、模板、变量协议及世界书触发结构变化，须先 `validate_card_tech({changes,worldbookCases?,buttonRequirements?})`，再向提案工具传成功的 `technicalValidationId`。单条世界书、正则和模板工具可用 `preview:true` 取得准确 `changes`；块路径用 `block:<原路径>`，批次可用 `worldbookBatch` 预检。凭据限当前端口、修订及完整候选，15 分钟有效。分组批准只取已验证的差量，在保存前针对最终候选和适用用例复验。缺证、过期、改包或复验失败报 `AGENT_TECH_VALIDATION_REQUIRED`，保留原工作副本可继续编辑。仅修改普通介绍、对白或备注不承担旧卡技术问题。工坊脚本没有第三方模块注册表，新增未登记依赖不准写入。

## ST 默认全兼容与严格沙盒（v1.1）

`engineConfig.readStCompat({})` 读 `{revision,stCompat}`；`engineConfig.saveStCompat({expectedRevision,stCompat:{defaultSandbox:false}})` 切到严格沙盒；`defaultSandbox:true` 为默认全兼容（推荐）。`panelGeneration:false` 与 `autoSend:false` 是两个独立的 ST 全局计费开关，初装和未留下本地确认依据的旧库均默认关闭，仅在全兼容时提供默认放行；关闭只取消默认权，不抹去显式决定。旧配置补齐默认值，保存只传改动的字段。切换后重新 `playRead`。拒绝与从未选择分开存储；同作品换版不继承旧批准，未重新确认时也不会用默认许可冲掉既有拒绝。关闭旧版 `trustCardUi` 不等于对某一张卡明确拒绝。历史版本仅删除、未保存的撤销记录无法反推。

逐卡脚本、MVU、骰池、面板、远程域名和全局计费放行均限本地资料目录实例。关停后复制目录或换机，作品和档支可按底本凭据恢复，原来存下的允许不作为目标机授权；拒绝仍然有效。旧库没有本地绑定时也须重新选择。审批身份只写在本机存储，不进入卡、对话、API 或授权票。全兼容模式对隔离显示和原生变量协议的默认能力保留；它不授予自动发楼或自动付费生成。面板取回文字仍可选逐次确认、本档同意、本卡或全局授权，撤回后在途与过期票不生效。

ST / AT 开档和读档快照的 `cardCapabilities` 与 POST `/api/rph-0.2/ui-capabilities` 的 `{instanceId,method:'read',input:{card}}` 返回中的同名字段：`{defaultSandbox,states,remoteScriptDomains,risks,mvuVersion,sessionId?,branchId?}`。`card` 使用原样 `cardUiIdentity`。`states` 按能力给 `allowed | needsApproval | denied | unsupported`，`unsupported` 不展示授权按钮。ST 快照按本档重算，附 `sessionId,branchId`。上述卡级端点仅缓存最近一次读档投影；切档、变更授权后先 `playRead`，两项身份不一致时勿套用骰池状态，应调用 `readStRollPoolGrant(S)` 核实。域名列表是已解析的静态声明，不能代表任意动态脚本行为。仅发现脚本声明不代表宿主具备执行该脚本的桥；资源仍逐面板核对地址和类型。

作品详情和导入预检把“你对域名做过的选择”与“现在是否能加载”分开：

- `cardCapabilities.blockedBy?` 按受影响能力列出当前首个尚未满足的前提，例如 `remote_script: 'card_iframe'`（要先开启这张卡的交互界面）、`remote_script: 'network_fetch'`（已阻止本卡联网）或 `static_media: 'remote_script'`（已阻止外链）。上层明确拒绝时，下层有效状态为 `denied`；没有选择时仍为 `needsApproval`。逐项重读，不自动解除上层限制。
- 已有匹配的域名决定时，`remoteScriptDecision?` 为布尔；它不是授权票。即使上层限制使外链无法加载，仍可撤回已记录的信任。导入时若另有前提未满足，原卡照常入库，明确告知未新增信任；不悄悄打开其他开关。详情操作前重读版本、域名、有效状态及同一选择。
- 作品详情反复绘制时，同一客户端、引擎与作品只合并尚未返回的展示查询。`mountWorkRemoteAccess(container, api, target, { onCapabilities })` 把本次核实的 `cardCapabilities` 交给当前详情的资源提示，没有脚本域名时也交付。域名表不代表图片清单。展示结果不作授权依据，不跨次保存；入库确认、按钮决定前和决定后的状态核对均独立读取。切换或关闭详情后不更新原位置。
- 认证 `ui-capabilities.read({card})` 的 `decisions` 仍只含本版本显式决定。若同一作品的其他版本留下仍生效的拒绝，则 `inheritedDenials?: string[]` 列明受影响的通用能力。双端开档自动同步跳过这些项；仅玩家主动更改本卡权限才能改选。旧版决定不随之改写。骰池状态只有匹配本档本支才可直接展示，否则单独查询。

- 🟢 `card_iframe` 只开隔离面板；`static_media` 仅卡声明的 HTTPS 静态媒体、样式，不给通用网络权。ST `script.rollPool` 仍限当前 EJS 上下文，只读同步；`mvu.submit_update` 仅单卡启用的 `[mvu_update]` 条目，须同时声明工具名、`stat_data`、`operations`。普通声明 v1，`mvu_submit_update/v2` 联合交付；混合、与现有变量方言冲突或不支持版本不自动签发。只操作本档，不启用禁用初值。原逐卡批准和撤销接口继续有效。
- ST 全兼容默认允许 `panel_dynamic_code`（仅在单卡隔离帧中允许 eval、new Function、Blob）及本卡声明的外部脚本和整页。严格沙盒未授权为 `needsApproval`；先开启本卡 `card_iframe`，再按需信任。前端根据每次新快照重建隔离帧与 CSP，不给同源权、认证 RPC 或宿主代码执行权。AT 直导的 ST 卡复用隔离显示和外链默认策略；原生 AT 与需要扣费的能力不继承这项放行。
- ST 的 `remote_script` 包括外部脚本与 HTML / `.txt` 整页；风险为第三方代码可读取面板已获准的数据。展示 `remoteScriptDomains` 全部域名。将 `{kind:'ui-capability',card,capability:'remote_script',allow,domains:remoteScriptDomains}` POST `/desktop02-approval`；用返回的 `confirmation` 加上述字段（去掉 kind）调用同一 UI 端点 `decide`。按卡版本和域名集合记住，名单不一致或缺确认拒绝 `CUSTOM_UI_CAPABILITY_DECISION`。撤销用 `allow:false`。普通 `network_fetch` 不代替远程代码审批。`auto_send_message` 会调用模型产生费用，除全局开关外也可走原 `ui-capability` 逐卡确认，不传 domains。本地事件脚本与 `generateRaw` 走下述两项独立审批；本地插件 `localPlugins.enable`、联网搜索按原独立审批及场景规则，不由卡授权代办。
- `panel_dynamic_code` 和 `panel.generate` 也支持同一 `ui-capability` → `decide` 流程，不传 domains。`panel.generate` 是面板取回正文，`auto_send_message` 是自动发楼；两者互不授予。明确拒绝优先于默认放行，旧 `invoke_model` 拒绝也阻止面板生成。
- 🔴 凭据、跨作品存档或记忆、宿主文件与 Shell 不可授权。工坊不允许未登记模块。缺域名声明、动态新域、资源类型或所属面板不符均不能靠设置默认许可绕过。

### 原作外部访问

外部访问与「卡内交互与渲染」里的兼容模式、自动代发和模型调用分别保存。全局用 `engineConfig.readStCompat({})` 和 `engineConfig.saveStCompat({expectedRevision,stCompat:{externalAccess}})`。`externalAccess` 可写 `restricted`（限制外部访问）或 `public`（全部解除原作资源限制）。未选择的旧配置和初装不添加此字段，沿用原资源策略，读作 `standard`。从其他资料目录恢复的放行不生效。

作品详情先 `cardUi.inspectWork({runtimeId,workId})`；已开档用本次 `cardUiIdentity`。`cardUi.setExternalAccess({card,mode})` 只接受 `restricted | public | follow`，返回 `{card,cardCapabilities}`，使用本次身份和选择绑定的一次性确认。`follow` 仅撤销这项作品覆盖，恢复跟随全局；未改旧的逐项拒绝。批准限当前本机、作品及版本，拒绝换版继续有效。版本或来源已变先重读，不能换到新版重放决定。导入前只能预选，导入成功后核实际身份再保存选择。

`cardCapabilities.externalAccess` 为 `{defaultMode, override, effectiveMode, blockedBy?}`。前后两个模式为 `standard | restricted | public`；`override` 为 `follow | restricted | public`。明确拒绝或未启用的面板优先，`blockedBy` 指向 `card_iframe`、`network_fetch`、`remote_script` 或 `external_access`（试玩受原作限制），此时 `effectiveMode` 为 `restricted`。旧宿主无此对象不能显示已解除。切换后重读本卡和在玩档；遇到未明回执只查原选择，不用按钮态代替结果。

「限制」保留本地内容，阻止此范围后续外部资源、过期返回和旧缓存复用。「全部解除」允许受信宿主为原作隔离页代理正常公开资源，不按域重复授权；不向页面开放通用网络、宿主对象、凭据、文件、私网、跨作品内容或收费操作。实际资源仍须核来源、当前挂载、载荷与目的地址；拒绝、来源不匹配、解析或下载失败以及超限按原错误码和 `resource` 原因展示，不能只凭选择成功宣称已加载。

## ST 本地事件更新器与独立模型代理（Stage 3 / 4）

`bootstrap.read().capabilities.stScriptUpdater` 为真时使用认证 `play` 服务。`S={runtimeId:'sillytavern',workId,sessionId,branchId}`。默认沙盒、面板、骰池、MVU 工具和远程脚本许可均不授予以下能力。`cardCapabilities.states['script.events']` 与 `states.generateRaw` 分别为 `needsApproval | allowed | denied | unsupported`。没有可执行本地入口、禁用脚本、浏览器加载器和嵌套页面包不可批准；多入口时以逐项读取为准。

1. `readStScriptGrants(S)` → `{scripts:[{card,requiresModel,update,generate}],modelSelection}`。`card` 为宿主给出的五维身份、源版本、卡修订、脚本 ID/摘要、卡版本、定义与世界书修订及摘要；不可自行拼接。`update/generate` 各含 `state,grantVersion`，批准时另有 `terms`。换卡、换档、换分支或换书须重审。每档只选一个更新器。
2. 每项分别 POST `/desktop02-approval`：`{kind:'st-script',card,capability,allow,grantVersion,terms}`，使用本项当前 `grantVersion`（首次 0）。`script.update` 的 `terms={paths,historyLimit}`：1–128 条现有对象叶路径，如 `[['bag','coins']]`，含本楼最近 1–16 条可见消息。`script.generate` 另须确认相同的可发送范围，`terms={paths,historyLimit,modelSelection,maxTokens}`，使用读取的当前主模型与 1–4096 输出 Token 上限。两项可独立审批，不匹配时不请求模型。撤销用 `allow:false,terms:null`。带一次性 `confirmation` 调用 `decideStScriptGrant({...S,card,capability,allow,grantVersion,terms,confirmation})`，返回同读取；每次变更递增版本并取消在途更新。
3. 正文先落盘；`readStScriptResult({...S,requestId})` 等待本进程该次发送或重生成的结果。`applied` 带 `revision,operationId,messageId,swipeId,variableUpdate,undoToken`；用现有 `st.variables.undo`，`expectedRevision=revision`。`skipped/rejected` 带 `code`，不撤回正文。冷开、任务被替换或无任务时 `skipped/ST_SCRIPT_NO_TASK`，改用 `playRead` 查存档，不重投。`playCancel` 带原 `runId` 可停止未提交任务。令牌只在本次会话有效，不写档、不进卡桥。
4. 代理只接收 user/assistant 文本，不接收连接、凭据、工具、系统指令或模型选择；每任务最多一次调用，等待 15 秒，输入 ≤32 KiB，返回 ≤16 KiB 文本。`ST_SCRIPT_UPDATE_DENIED` / `ST_SCRIPT_GENERATE_DENIED` 分别检查两项审批；`ST_SCRIPT_STALE` 重新读取，`ST_SCRIPT_ABORTED` 已取消，`ST_SCRIPT_INELIGIBLE` 非待结算楼，`ST_SCRIPT_UNSUPPORTED` 无可用入口，`ST_SCRIPT_*LIMIT/TIMEOUT/RUNTIME/PATCH` 等错误不自动重试。

## AT 当前档主笔首包干跑

`bootstrap.read().capabilities.atDryRun === true` 时，作者调试页可向认证网关发送 `service: 'atDryRun', method: 'inspect'`，不扩展 `play` 方法表。只接受 `{bindingId, scope, expectedRevision, text}`：从同一次 `playOpen` / `playRead` 取 `archiveBinding.bindingId`、`archiveBinding.scope`（`workspaceId, runtimeId:'agent-tavern', workId, sessionId, branchId`）及字符串 `revision` 作为 `expectedRevision`；`text` 是本次拟发送的非空纯文本。不能传记忆快照、人物权限、模型、额外上下文或工具。

返回 `{scope, sessionId, branchId, revision, messages, staticPrefixBytes, cache, contextSelection, worldbook}`。`revision` 为字符串。`messages` 含正式主笔首轮工具预算、原意提示及已启用的文风校正；`cache`、`staticPrefixBytes` 和命中位置为引擎组包阶段统计，不代表供应商计费或缓存命中；`worldbook` 分列 `hits`（含消息位置）、`deferred`、`notDelivered`、`trace`、`dynamic`、`recall`、`budget`、`execution`。仅在内存中还原本档受权记忆，按主笔视角过滤。该响应含完整调试正文，仅供当前档查看，不交卡片脚本或写入诊断日志。未配置模型时不推测上下文上限。预览不发送、不执行演员问答、插件钩子、外部检索、工具续调或结算，也不预报这些阶段产生的变化。

切档或重新连接后重新取绑定；`PLAY_ARCHIVE_RETIRED` / `PLAY_SCOPE_INVALID` 不得沿用旧结果。`REVISION_STALE` 请重读原档，`TURN_BUSY` / `SETTLEMENT_NOT_COMMITTED` / `SETTLEMENT_ARCHIVE_PENDING` 请先完成当前操作、结算或归档。干跑不生成发送回执，不替代 `playRead`。

## 工坊按底座读取制卡分册

`agents.open({kind:'workshop',runtimeId,workId})` 建立的工坊会话决定教程目录。`agents.run` 自动带入本底座轻导航；模型工具 `read_authoring_skill({topic})` 返回 `{topic,content}`，不接受路径、其他底座或作品身份。AT：`basics/worldbook/settlement/dry-run`；LW：`basics/perspective/anchors/ledger/stage`。ST 保留原 12 个主题、简报与按阶段加载。跨目录报 `AGENT_SKILL_TOPIC`；教程不会授予写权或开启其他底座的简报、技术校验工具。

## 离线迁档与整库救援（独立认证维护端口）

Windows 长目录保持原存档位置和相对文件名，在 SQLite 和同盘临时目录的原生入口使用扩展路径，覆盖日志、临时库和导出副本。超出当前 Windows SQLite 的路径字节上限时，返回 `SQLITE_PATH_TOO_LONG`；维护端口映射为 `TRANSFER_PATH_TOO_LONG`。请将数据目录或备份目标移至较浅的目录后重试，不在其他位置另建空档。

先正常退出游玩宿主，等待 `close()` 完成。可信本机壳在文件选择后从 `rph-0.2-trusted-bootstrap.mjs` 调用 `startArchiveMaintenance02({dataRoot, file, session, methods})`，持有返回的 `{endpoint,authorization,close}`。仅壳内代理发送 `POST endpoint`（127.0.0.1 随机端口 `/api/rph-0.2/maintenance`，`Authorization: <authorization>`、JSON `{method,input:{...}}`，≤8 KiB），不要把令牌、文件路径或作品对象发给网页、模型或卡片。完成后 `await close()` 再正常启动。与游玩 Cookie 不互通；`methods` 为本次明确开放的操作名数组，文件位于数据根外。普通游玩窗口不能热还原。

会话操作由壳固定 `session:{runtimeId,workspaceId,workId,sessionId}`，匹配设备本地已安装作品。LW 另带 `openingId,packageRevision` 和多开局 `openings`；AT 无登记内置作品带 `pack`；ST 外置卡库带完整生效源 `cardRevision`。不得从包内或页面取目录或替代身份。返回 `{ok:true,value}` 或 `{ok:false,error:{code}}`。

| method | input | value / 后续操作 |
|---|---|---|
| `exportSession` / `backupLibrary` | `{}` | `{kind,files,bytes}`，写新文件；包为明文，勿公开分享 |
| `preflightSession` | `{}` | `{preflightId,conflict,choices,branches,active,current,memoryRows,mediaMessages,...}`；先展示目标与来档 |
| `importSession` | `{preflightId,confirm:true,strategy?}` | 5 分钟内一次性使用；无冲突省略策略，有冲突仅可选返回的 `keep-both-branch` 或 `replace-with-pre-snapshot`。回 `branchMap,snapshotId`，ST/AT 另有 `sessionMap,importedSessionId,importedActive`。LW 并入分支；ST 另建档；AT 整树重映射 |
| `rollbackSnapshot` | `{snapshotId,confirm:true}` | 回滚非空快照，新进度导致 `TRANSFER_STALE`，禁止自动重试 |
| `restoreLibrary` | `{confirm:true}` | `{files,snapshotId,retainedUnreadableSt?}`，替换受管数据，不迁移设备凭据或授权。若有原位保留的不可解析旧 ST 档，以正整数单报数量，不含在 files 中。与来件同名报 TRANSFER_ST_COLLISION，未覆盖。备份遇此类坏档报 TRANSFER_ST_SESSION，不产出残缺备份。 |
| `prepareSafeMode` | `{force?:boolean,pluginFailure?:boolean}` | `{safeMode,reasons,quarantinedCount}`；检查配置与插件，坏配置隔离。标记生效后下次正常启动 `bootstrap.read().restoreStatus.safeMode` 为真，第三方插件停用 |
| `clearStageObjects` | `{confirm:true}`，只允许离线壳预绑定的 ST 工作区与作品，返回 `{databases,snapshotId}`。清除该作品各档独立舞台数据，保留正文；仅移出书架不会删除数据。 |
| `clearSafeMode` | `{confirm:true}` | `{cleared:true}`；修复故障后离线清除标记，再启动 |

客户端在本地取消整库还原、取消撤销或未选有效策略时，保留上次单档预检，不延长有效期。确认发送维护操作后清除旧预检；已发送的导入即使报错也不能复用旧编号。结果未知先核对本机存档和快照，不自动重发。

单档 ST 包在有数据时附带 `stage-objects.json`（图册和 KV）；预检只报告 `stageDatabases` 数量与本地分区版本 `stageRevision`。另存时随档重绑工作区、会话及分支；覆盖按来档完整替换（旧包无对象库即空），快照可回滚。删档随删除意图清理对应分区，整库备份含对象库，不含租约。

AT 单档预检按整棵存档树报告 `stageDatabases`（对象库总数）、`stageRevision`（相关本地分区版本）和 `stageCoverage`。新包为 `complete`；`legacy-unknown` 指旧包未记录面板进度，不能将 0 个随包对象库解释为原档没有进度。合并或替换按分支重绑，目标有无主残留、或旧包将覆盖已有面板进度时仅可 `keep-both-branch`。删除同一 AT 档连同其记忆、面板进度一起完成，不清理兄弟支。

`TRANSFER_HOST_BUSY`：等待正常宿主退出或当前维护结束。`TRANSFER_SECRET`：检查源文件中的凭据，禁止原样重试。`TRANSFER_CONFIRM` / `TRANSFER_CONFLICT` / `TRANSFER_STALE`：重新预检和确认。`TRANSFER_WORK`：核对已安装作品、版本与开局。若上次维护中断且留有未完成事务，正常启动报 `TRANSFER_RECOVERY_REQUIRED`，先离线运行 `prepareSafeMode` 让事务恢复，再核对结果。

### 局域网单档同步向导（v1.1）

控制面仍是上述本机认证 POST /api/rph-0.2/maintenance。可信壳调用 `startArchiveMaintenance02({dataRoot,methods,lan:{sessions,scratch,host?,port?}})`，methods 仅列本次授权的下表方法，不与文件迁档混用。sessions 是壳选定的 1–64 个已安装作品槽（字段同上，接收新档也要预选空槽，每棵 AT 树一个入口）；scratch 是根外私有临时目录。仅独立数据节点监听选定的私网 IPv4（默认 127.0.0.1、随机端口）。双方首次操作先恢复事务并独占根目录，直到壳 await close()；lanStop 只关数据节点。维护令牌、配对码、路径、作品对象与网络私钥均不得交给游玩网页、卡片或模型。扫码/输码由可信壳完成，禁止记录请求体或把码放入 URL。

| method | input | 结果 / 下一步 |
|---|---|---|
| `lanStart` | {confirm:true} | 授权配对端读取所选槽，返回 {invite:{host,port,publicKey},fingerprint,code,expiresAt}。仅 invite 入二维码；六位字符串单独短时显示，默认 120 秒，五错锁定，一次只接纳一台 |
| `lanInspect` | {host,port,publicKey?} | 扫码传原 invite，手输地址省略公钥并从数据口读取；回 {inviteId,fingerprint}，核对两机指纹后才输码 |
| `lanPair` | {inviteId,fingerprint,code,confirm:true} | 必须与本机刚核对的邀请一致；成功进入 connected，不返回会话密钥。默认有效期 10 分钟 |
| `lanStatus` | {} | {state,pending}。监听侧 idle → listening → paired → awaitingApproval → paired；发起侧 idle → verifying → connected → planned → syncing → connected。过期 expired；关闭节点回 idle。pending 非空才显示接收确认 |
| `lanPlan` | {} | 返回 [{id,status,local,remote}]，两端摘要为 {runtimeId,workId,sessionId,branchId,revision,turnCount,digest,bytes} 或 null。方向按发起端：identical / work-missing 不传内容；push-clean / pull-clean 只准相应方向；conflict 不预选覆盖。仅变化档传完整单档包，并非逐字节差分 |
| `lanSync` | {id,direction:'push'或'pull',confirm:true,strategy?} | 每次一档。仅 conflict 必选 keep-both-branch 或 replace-with-pre-snapshot；clean 不传策略。推送等待对端本机批准，拉取由本机确认。回 {status,bytes,snapshotId?,importedSessionId?,branchMap?}；成功或失败均重新 plan，不重复使用旧 id |
| `lanApprove` | {approvalId,confirm:boolean} | 接收端从 pending 取一次性 approvalId，展示 status、local（本机）、remote（来档）、实际 strategy 与 choices。明确同意才写入；拒绝、断线、超时均撤票。须在本次请求时限（最多 15 秒）内完成，返回 {accepted} 只代表决定已收到 |
| `lanStop` | {} | 停止监听或连接，撤销待审批、清除计划，等待在途操作结束；可重新配对 |
| `lanReceipts` | {} | 本机所选槽最近一次接收回执数组，含 runtimeId、workId、sessionId、status、bytes、receivedAt、snapshotId、importedSessionId、branchMap。重开维护口仍可核对 |
| `lanRollback` | {snapshotId,confirm:true} | 先停止节点；仅接收机所选槽的已登记快照可回滚，返回 {snapshotId}。回滚后撤掉原收据，不支持远程回滚 |

TRANSFER_HOST_BUSY（409）先退出游玩或其他维护；TRANSFER_SECRET 整档拒绝，先在本地移除敏感内容。TRANSFER_INPUT / TRANSFER_DENIED 为参数或权限不符。LAN_ADDRESS / LAN_ORIGIN 检查地址与来源；LAN_PAIR_CODE 重输，LAN_PAIR_USED / LAN_PAIR_LOCKED / LAN_PAIR_EXPIRED 重新开节点。LAN_STATE / LAN_BUSY 检查阶段或等待；LAN_CONFIRM / LAN_DIRECTION / LAN_STALE 重新核对计划与审批；TRANSFER_WORK / TRANSFER_PENDING / TRANSFER_CONFLICT / TRANSFER_STALE / TRANSFER_SNAPSHOT 检查作品、结算、策略、进度或快照。LAN_LIMIT / LAN_INTEGRITY 拒绝无效包。LAN_AUTH / LAN_REPLAY / LAN_EXPIRED 关闭旧连接。写请求发出后如遇 LAN_TIMEOUT / LAN_DISCONNECTED / LAN_UNKNOWN、认证失败或缺少成功回执，显示“结果待核实”，先在接收端核对本机回执、实际进度与快照，绝不自动重发或以无回执推断未写入。

## LW 分支选模、上下文隐藏与完整分支成书

`bootstrap.read().capabilities.lwSessionControls` / `storyBookSkipHidden` 分别表示会话控制、成书筛选。认证 `play` 服务中 `S={runtimeId:'cooperative-rp-runtime', workId, sessionId, branchId, openingId}` 来自 `playOpen` / `playRead` 的顶层 `branchId` 与 `opening.id`，不要使用记忆复合键。仅正式 LW 作品包。写入前等本轮场记结束；`expectedRevision` 原样传该分支快照的字符串 `revision`。

- `getActorModelOverrides(S)` → `{branchId,revision,actorModelOverrides,channels:[{id,providerId,model}]}`。通道表在打开存档时从本机已配置供应商建立，重读时剔除已撤权选项；只传回所选 `id`，新增连接后关闭重开该档。服务端在保存和实际调用前复核授权。无凭据、地址或后端对象进入作品。已存通道缺失时不回落，可用当前快照整表清空再选。
- `setActorModelOverrides({...S,expectedRevision,actorModelOverrides:{角色ID:通道ID}})` 整表替换；`{}` 清空。未覆盖演员及其他岗位沿用团队路由。仅当前支线的固定或已登场动态人物可选。
- `setTurnHiddenFromContext({...S,expectedRevision,turnNumber,turnId?,hiddenFromContext})`，楼号从 1 起，严格布尔，`false` 恢复。两种写入都回 `{branchId,revision,changed}`，相同设置不增加修订。隐藏楼仍可阅读，输入和回复均标 `hiddenFromContext:true`，不回滚已结事实、时钟、硬账或后续转述。`TURN_BUSY` 先完成当前回合或恢复；`REVISION_CONFLICT`、`LW_TURN_MISMATCH`、`LW_BRANCH_MISMATCH` 重读再确认；`LW_ACTOR_UNKNOWN`、`LW_MODEL_UNKNOWN`、`LW_MODEL_CONFLICT` 核对演员与本机通道，不自动换源。
- `storyBook.preview` / `storyBook.export` 可用 `{scope:S, expectedRevision, skipHidden?, metadata?, splitOptions?, ...}` 替代 `messages`，二者不能同时传。宿主直接读该分支全部 `readStoryMessages()`，不截到阅读窗口；分章前按 `skipHidden`（布尔，默认 `false`）过滤，预览和 `txt/md/epub` 一致。`export` 原 `format,tier` 等选项不变，`tier:1` 为离线成书。旧调用仍可直接传 `messages`。筛选改变须重新生成，不复用旧章节。

## LW 同档分支：列出与切换

`bootstrap.read().capabilities.lwBranches === true` 时，认证 `play` 对正式 LW 作品包提供以下方法。`S` 沿用上节的当前档、开局和活动分支，不是记忆复合键；不同开局各有自己的分支树。

- `listBranches(S)` → `{branchId,revision,branches:[{branchId,parentBranchId,forkTurn,turnCount,revision,updatedAt}]}`。顶层是当前分支，两处修订均为字符串。只列元数据，不加载各支正文。
- `switchBranch({...S,expectedRevision,targetBranchId})` → 与 `playRead` 同形的目标快照。`expectedRevision` 是当前分支的修订。目标取自列表，如 `main`；切换不复制楼层、不重发、不修改分支正文。成功后用新快照整体替换阅读、面板与 `archiveBinding`，后续以新 `branchId` 发送。活动选择随同档同开局冷重开恢复。`playFork` 保持创建后自动切入新支的行为。
- `TURN_BUSY` 等待发送、场记或前景恢复完成；`LW_TURN_MISMATCH` / `LW_BRANCH_MISMATCH` / `REVISION_CONFLICT` 重读当前档；`BRANCH_NOT_FOUND` 刷新列表。请求中断先 `playRead` 核对活动分支，不自动重试。与跨档 `sessionManagement.switchBranch` 无关。

## LW 冷开核实与离线遥测

正式 LW 存档最新楼有提交号时，快照带 `lwLastSubmission:{requestId,turnId,turnNumber}`，仅用于定位，不是本次发送的终态。冷开后用原 `requestId` 与 `S` 调 `playRead`，核对 `requestOutcome`、`requestEvidence.committed` 和 `requestEvidence.turnId`；非最新楼同样按本分支原提交号查找。不存在、错档或错分支不能靠当前楼号认领成功。

受信任的测试端口可选 `modelPorts.observeLwDispatch({workId,sessionId,openingId,branchId,submitRequestId,requestId,role,actorId?,phase,toolRound})`。这是逻辑调度，`requestId` 为岗位请求号，物理调用须另接供应商 `observeProjection` 和 `onCall` 的 `callId`。不向浏览器投影演员名单、实收正文或完整性结论。仅离线录制器核对实收和终态后标记 `actorInputsComplete`；未记录或证据不足必须判缺证。

## ST 外链资源与候选诊断

素材失败时，可信客户端按原错误码和可选的 `error.resource:{kind,stage?,upstreamStatus?,depth?}` 显示原因。上游 HTTP 仅取素材响应的 `upstreamStatus`，不能用本地接口的 400 代替。`depth` 为引用失败的样式依赖层数；`stage` 可区分地址、解析失败、非公网或代理合成地址、跳转与子资源。用同一错误码合并诊断时，仅在各项证据一致时给出一份资源信息；单项重读成功只移除本项，关面板清除剩余项。诊断不回显路径、查询串、网络地址、原始异常和素材内容；隔离帧只接收原有通用失败。未声明来源、非公网限制、远端响应与解析失败均不是缺少玩家授权，不能引导信任外链或重发本轮。

认证 POST `/api/rph-0.2/ui-capabilities`：`{instanceId,method:'loadPanelResource',input:{card,scope,messageId,panelIndex,sourceEntryId,url,kind}}`。从当前助手楼 `authorPanel.resources` 或对应 `additionalPanels` 取精确 URL 和类型；主面板序号 0，追加从 1 起，无来源 ID 传 null。`script` 返回 JS，`remote-document` 返回整页 HTML 或 `.txt` 文本，`image` / `css` 不变。返回 `{url,status,contentType,bodyBase64}`，文本按 UTF-8 解码，仅交隔离帧。只取原卡静态声明与当前面板交集，禁止自带头、Cookie 或认证信息；仅公网 HTTPS；全兼容模式可跟随最多 3 次同源无参数的路径跳转，每跳重验授权、DNS 与公网地址，严格模式不跟随。CSS 相对依赖按最终路径解析，响应仍回传申请 URL。支持 gzip、deflate、br；下载与解压分别限 8 MiB，面板请求共用 15 秒期限。`CUSTOM_UI_CAPABILITY_DENIED` 未授权，`ST_AUTHOR_PANEL_SCOPE` 来源过期，`ST_PANEL_RESOURCE_UNDECLARED` 未声明，`ST_PANEL_RESOURCE_ORIGIN/TYPE/LIMIT/TIMEOUT/HTTP/FETCH` 分别表示地址、类型、体积、超时、HTTP 状态或传输异常。

[ST 独立底栏](../st-panel-resource-api.md)复用该入口，另用 `{card,scope,templateId,url,kind:'binary'}` 精确定位已声明的静态素材，不能混传楼号、面板序号或来源条目。

`playOpen` / `playRead` 的 `stShellState.compiled.pendingRuntime` 可含 `remoteScriptDomains`（去重排序）和 `remoteScripts: [{source,domain,url,kind}]`。无发现时两字段省略。`source` 为原卡字段和从 0 起的序号，`kind` 为 `literal`（字面）、`derived`（如跨脚本目录拼接）或 `pattern`（版本等动态片段）。最多 512 条，不含片段，查询串仅显示 `?…`。仅作离线依赖提示，不执行、不请求，也不保证穷举。

审批只取 `cardCapabilities.remoteScriptDomains`（面板真实声明），按 `states.remote_script` 展示状态。不要合并两份域名或用候选 URL 发起加载。混入额外候选域名会被 `CUSTOM_UI_CAPABILITY_DECISION` 拒绝，授权和拒绝均不改写静态发现；严格模式须逐面板匹配精确声明。全兼容模式还接受当前面板或独立脚本原文声明的 HTTPS 来源下派生的 JS、模块、样式、图片与 HTML/TXT 路径；不接受从回复、诊断或远程正文新增来源，不接受派生查询串或跨类型冒用。舞台读取静态资源时，单独的数字时间戳防缓存参数 `t`、`_` 或 `timestamp` 在帧内剥离，不转发。指向固定或无版本路径的已知 MVU Schema 注册模块由本地实现解析，不下载。每次取用仍检查当前档、许可和公网 DNS，拒绝优先。未声明时报 `ST_PANEL_RESOURCE_UNDECLARED`。

## ST 隔离舞台：入口读取与独立帧（v1.1）

已签发的消息面板可通过 `triggerSlash` 提交单条字面玩家输入 `/send 文本` 或 `/send 文本 | /trigger`。没有本卡代发授权时，两端只填当前空草稿，不执行命令、不调用模型；玩家已有输入或切换档案则不覆盖。有授权时 ST 使用本档既有命令入口。AT 不执行 ST 写命令：使用 `playAction(original-ui:command)`，附当前分支、请求号和 `payload:{templateId,command,expectedRevision,panelSource:{messageId,panelIndex,sourceEntryId,cardRevision}}`。只追加时沿用 AT 原面板追加；带触发时用 AT 一次正常玩家轮，提交结果和用量归同一请求。两种操作都核对当前授权、面板来源、作用域、修订和回执。未签发、已撤权、晚到和越权命令不能借此执行；页面不自动重发。多命令、控制宏、改变量、系统消息和改写聊天不属于本入口。

普通消息面板取得本卡脚本与代发许可后，可调用 `createChatMessages([{role:'user',message}])`。只追加一条非空玩家消息，按字面保留引号、换行和管道，不代写其他角色，不改历史，不触发模型。未获准时不提供该接口，撤权或版本变化后调用失败，不能把填入草稿当作已发送。ST 仍通过原会话的 `/send` 及独立的 `/trigger` 授权执行。AT 两步操作沿用原面板的草稿保护；草稿冲突、明确拒绝或未确认时，除返回错误外还在面板外提示，即使作者脚本自行吞掉报错也不能假报成功。

AT 通过同一已签发消息面板的 `original-ui:command` 追加。成功回执 `{appended:true,generated:false,triggerRequestId,...}` 中的后续请求号由宿主分配，仅留在可信客户端。原面板随后明确调用 `triggerSlash('/trigger')` 时，使用这个请求号，payload 的 `afterRequestId` 指向追加请求。宿主复核原成功回执、面板、作品版本、档、支、当前修订、末条玩家消息及实时权限，仅以现有末条输入生成一次，不追加第二条；回执为 `{appended:false,generated:true,afterRequestId,...}`。两次请求各自记账，同号只取回；无对应追加、被其他操作隔开、改号、换帧或越权均不得生成，结果未明时不补投。此能力不扩展到独立脚本、舞台应用、工坊模板或任意斜杠命令。

AT 原开场与首条消息的显示归属：当本次完整开场（包括表单前后的叙述）由原生开场模板呈现时，只有第一条助手消息 `messageId:'opening'` 可带 `openingTemplateId:'original-opening'`，并且必须对应本次 `originalUi.templates` 里唯一的同名顶部模板。独立消息面板、ST 专属显示投影和作者自报的模板名不能替代此证明。该字段只随游玩快照返回，不写进存档和模型消息，也不授权执行代码、写变量或自动发送。双端用 `openingDisplayTemplate(snapshot)` 判断候选，只有本次实际挂载成功才去掉对应消息的静态副本，其他模板成功不算。失败、撤权和纯文字阅读保留可读正文。显示归属不授予初始化权限。客户端另行[核对开场原文与模板](../../client/runtime-shell/original-card-ui.mjs)，再按[初始化器规则](../../compatibility/st-compat/bridge/literal-initializer.mjs)处理。

AT 原生消息面板的被动图片：双端 `mountAtMessagePanels` 透传本次投影所用的 `play.messages[].messageId` 至 `mountMessageAuthorPanels`。只给当前快照中真实的助手消息绑定图片。无真实号、组合帧或无来源时仍走原显示路径。父窗把每个模板的完整 id 映射到 `{messageId,panelIndex,sourceEntryId,revision}`，下标取渲染后 `authorPanels` 的原顺序，修订为 `play.revision` 字符串。不得从模板名、楼层位置或缺省开场推断消息号。`prepareOriginalUi({card,scope,messagePanel})` 只签发该版、该楼与原声明相符的图，详见[消息面板图片的签发与释放](../original-ui-resources.mjs)。旧模板的文档、存储和资源通道独立。

同一原卡的普通显示规则、含 EJS 的显示规则可以混用。AT 通过隔离舞台显示 ST 原卡时，按楼从原文（如有插件则取其显示结果）开始，只跑一次 ST 显示链。按实际命中的规则、深度和最终存活区间拆分正文和面板。没有命中的模板不参与求值；正则捕获的正文不能变成作者模板。消息面板仍以原规则标识绑定，正文与翻译输入不重复带上拆出的页面代码。重读和冷开以当时的存档修订、分支和授权为准。显示处理不回写原文、提示历史或变量。

直接导入 AT 的 ST 卡（legacy-st）也可返回 `stShellState` 显示投影。`displayOnly:true` 表示仅供显示。全局显示正则先于卡内正则，沿用 ST 的单卡正则开关和标签宽容设置。`regex.allowCardRegex` 缺省为 `true`；显式关闭后，开启 `stCompat.trustCardUi` 不会重开单卡正则。重读原楼和生成建议时按该选择处理，只有重新允许才恢复卡内规则。全局正则和面板授权各自独立。按其 display 的 id 对齐 messages[].messageId；空 html 表示已经消费或隐藏，不能回显原文。双端复用作者面板和舞台，不再重复挂载相同的开场或 Helper。AT 保留原 runtimeId、作品版本、五维绑定、模型、记忆、结算和分支；显示投影不签发 ST 写命令、改书或生成许可。AT 舞台支持 readEntry、prepareFrame 和只读的 readWorldbook，资源与对象库按 AT 当前档和版本核对，不借用 ST 许可。独立脚本可用 `getButtonEvent(name)` 注册帧内事件，也可包装本帧的 `TavernHelper.triggerSlash`；包装不改变宿主对每次请求的授权检查。

AT 原卡自检读取 `compiled.book.name` 和 `compiled.ejsTemplates.enabled`，分别来自该版本绑定的主书和本次 AT 模板执行器。后者通过只读的 `SillyTavern.getContext().extensionSettings.EjsTemplate.enabled` 提供，不授予执行任意脚本的能力。快照不附整本书。面板或独立舞台调用 `getWorldbook(name)` 时，可信客户端用当前绑定调用 `stStage.readWorldbook({...B,name})` → `{name,revision,entries}`。条目与 AT 原界面使用同一只读投影，含原启停值，不参与世界书选择。错书、错档、切支、失权或修订不符均拒绝；不得改走 ST 桥、读全局书或请求写入。

ST、AT 的本卡书读取仅对条目 `content` 区分资源 JSON 的转义与真实路径。完整对象可有单独一行题头；只有引号转义使原字符串看似共享目录、题头与其他原文安全、逐字段公开检查后能无损序列化回完全相同的 JSON 时，才能原样读取。路径、私有键或认证内容、重复键与无法核实的歧义仍按原规则省略该字段。标题、扩展、动作载荷和其他投影不沿用该判定。读到资源不授予执行权，也不改变对模型的启停位。

当 `bootstrap.read().capabilities.stStage === true`，可信客户端向认证 POST `/api/rph-0.2` 发送 `{instanceId,service:'stStage',method,input}`。从同一次 `playOpen` 或 `playRead` 取 `B={bindingId:archiveBinding.bindingId,scope:archiveBinding.scope,cardRevision:cardUiIdentity.cardRevision,expectedRevision:revision}`。修订为字符串。五维作用域与绑定必须完全相同，卡内代码不能指定这些字段。

- `stShellState.compiled.stageApps` 是描述符数组（无入口时为空），含 `kind,appId,source,digest,bytes,enabled,entry,mountHints,bridgeApis,dynamicHints,remoteHints,unpackedBytes?`。不含源码；提示不是授权。按列表顺序装载已启用的 `card-script`；`panel-document` 仅在助手楼 `authorPanel.stageAppId`（含追加面板）匹配时就地接管，不重复执行。命中独立舞台的面板只留标识和元数据，html 为空字符串；用 readEntry 读取整页。
- `readEntry({...B,appId,digest})` → `{appId,digest,bytes,kind,text}`。宿主按当前原卡重验 UTF-8 SHA-256 与来源；`kind` 为入口类型。只读不执行。严禁从消息、候选或旧缓存替代入口。`ST_STAGE_APP_UNKNOWN` 未登记；`ST_STAGE_APP_DISABLED` 禁用；`ST_STAGE_APP_STALE` 换卡、换档、换版、修订或摘要不符、面板已失效；`PLAY_SCOPE_INVALID` 错作用域；`CUSTOM_UI_CAPABILITY_DENIED` 面板未启用；`HOST_02_INPUT` 未登记输入。
- `prepareFrame({...B,appId,digest})` 为舞台申请空白载体；普通作者面板改传 `{...B,messageId,panelIndex,sourceEntryId}`（主面板 0，无来源传 null）。返回 `{url,frameId,mode,epoch,expiresAt,channel?}`，30 秒内限一次 GET，过期或重放 410。不得指定模式、地址或请求头。只在全兼容且允许 `panel_dynamic_code` 时签发 `compatible`，否则为 `strict`。严格模式仍须先允许本卡隔离面板。最多待领 64 个，超限 `ST_STAGE_FRAME_LIMIT`。

- `channel` 是可信加载器的私有票。把完整租约交给 `RPH02StageFrames.mount(iframe, lease, html)`；不得记录、持久化、拼入 URL 或转交作者。换楼、换档、换版或撤权时 dispose 并按最新修订重新申请。仅 compatible 独立舞台可取得对象库和资源通道；对已签发的助手楼分组和 AT 原规则逐字固定单框，`frameStorage: 'group' | 'literal'` 标识只供本页 Web Storage 的通道，不授予舞台命令、资源代理或任意库访问。strict 和普通面板无通道；旧调用方仅使用 URL 不自动获得能力。`readEntry` 仍只返回原五字段。
- 全兼容独立舞台可调用 `await RphStageChildren.mount(source)`，传本地 HTML 字符串或 text/html Blob（上限 8 MiB），得到 {frame, port, close}。把 frame 插入本舞台 DOM；子页加载后检查 message 的 source 为 parent、data.type 为 st.stage/child，使用 ports[0] 与外层异步交换本卡数据。close() 关闭通道并移除子页。子页为独立不透明源，沿用舞台 CSP；不传存档、宿主票据或宿主操作端口，不支持跨帧同步读写控制器。严格模式不提供此入口。
- 对象库按工作区、系统、作品、会话、分支隔离。只有事务 complete 才表示提交成功，冲突不自动重试。独立舞台可按入口清单和 remote_script 域名授权取得模块及同源派生资源。样式表的图片、字体由宿主逐项检查后内联，不授予浏览器联网能力。可信页面可监听 iframe 冒泡的 `st.stage/diagnostic`，detail 为 `{code,resource:'module'}`，固定码 `ST_STAGE_MODULE_DENIED`、`ST_STAGE_MODULE_UNAVAILABLE`、`ST_STAGE_MODULE_LIMIT` 只供提示。已退役的资源通道返回 403，帧内按 `ST_STAGE_APP_STALE` 处理，不将换楼误报为资源不可达。详见[对象库与模块契约](../../compatibility/st-compat/stage-storage-and-module-contract.md)。
- 对象库写入超额时，即使作者脚本已捕获单值异常，原事务仍中止，页面可收到同一诊断事件 `{code:'QuotaExceededError',resource:'storage'}`。先重开核对原有记录，较小的内容可在新事务中另存。模型已经返回或作者页面显示制作完成，都不能证明附件保存成功。

### ST 单档世界书副本（v1.1）

发现 `stWorldbookWrite: true` 后，沿用上面的认证 `stStage` 与同一快照 B。只访问 `stShellState.compiled.book.name` 对应的本档主书，不含全局挂载书。需当前卡的隔离面板许可。修改仅在当前分支的正式保存中生效；原卡、工坊底本、全局书与其他存档保持独立。

- `readWorldbook({...B,name})` → `{name,revision,entries}`。修订为存档修订字符串，条目采用 getWorldbook 格式（uid、name、enabled、content、strategy、position、probability、recursion、effect、extra）。
- `writeWorldbook({...B,name,command,entries})`：`createWorldbookEntries` 追加（可省略 uid，由宿主分配）；`updateWorldbookWith`、`replaceWorldbook` 提交完整目标数组，空数组即清空。删除用 `command:'deleteWorldbookEntries',uids:[...]` 替代 entries。脚本函数、筛选谓词只在隔离帧内求值，严禁向宿主提交可执行回调。使用读取时的修订，拒绝期间已变化的旧稿。
- 若回调只改开关，隔离舞台可用 `command:'patchWorldbookEnabled'` 和 `entries:[{index,uid,enabled}]` 只传变化行。仍须同一授权、同一主书和读时修订；返回 `{status:'applied'|'unchanged',revision,changes}`，不回整书。无改动不建版、不广播；失收先读回。参见[会话世界书的开关差量校验](../../compatibility/st-compat/session-worldbook.mjs)。
- 其他命令成功返回 `{status:'applied',revision,worldbook,new_entries?,deleted_entries?}`，worldbook 为提交后条目数组；下一次请求与读书使用同一副本。面板原生方法通过 `st.worldbook.read`、`st.worldbook.write` 命令适配，身份由可信端绑定。写后重新 playRead；遇断流先读回，不自动重放。
- 原生 PNG 新建的世界书副本按卡源内容校验，不依赖文件修改时间。旧时间戳副本仅在源机仍匹配原卡时由单档导出转换，迁档和 LAN 仍须预装相同作品；独立分叉须另选该档迁移。客户端审批与交互仍使用本机 cardRevision，不从迁入档继承授权。
- 每批最多 1024 条或 UID、768 KiB UTF-8 JSON，物化书最多 20000 条、8 MiB，保存中的版本索引与变动数据合计最多 8 MiB。越界 `ST_WORLDBOOK_LIMIT`；非法结构、重复或不存在的 UID 为 `ST_WORLDBOOK_INPUT`；其他书 `ST_WORLDBOOK_SCOPE`；副本底本变化 `ST_WORLDBOOK_SOURCE_CHANGED`；过期 `PLAY_ACTION_STALE`、存档 CAS 冲突 `ST_SAVE_STALE`；在途 `TURN_BUSY`。作用域、授权与绑定错误同舞台。拒绝整批，不部分提交。

### 三引擎分支树和历史窗口（v1.1）

认证 POST `/api/rph-0.2`，service 为 play。bootstrap.read().capabilities 的 branchTree、historyPage 分别列出支持的 runtimeId。旧 LW 仅正式作品包；受信 LWN 预览使用下述独立只读绑定。两项均只读，不切档、不运行卡片脚本或插件、不触发生成。原 playOpen、playRead、LW listBranches 与 switchBranch 不变。

从同一次快照取 H={bindingId:archiveBinding.bindingId,scope:archiveBinding.scope,expectedRevision:revision}，修订是字符串。LW 另传 openingId:opening.id 和 branchId:branchId，均取快照原值，不能用可能含开局编码的 scope.branchId 代替。ST、AT 不传这两项。

**LWN (`protocol: 'lwn/v1'`)** 只使用当前快照的 `historyBinding: {bindingId, scope}`。传 `H = {...historyBinding, expectedRevision: revision}`，不附加顶层 branchId 或 openingId。scope 必须与当前 memoryScope 的工作区、运行时、作品、存档和分支逐项相同。只读当前档的分支树和当前支的已提交可见消息，开场为第 0 楼，沉默楼只有玩家输入。树与页的 openingId 都是 null。切支由玩家选择同档的分支，再显式调用 `playOpen({runtimeId, workId, sessionId, branchId})`，不调用旧 LW 的 switchBranch。

此绑定不能用于记忆、舞台或编辑。换档、换支、关闭或服务重开后失效；同档同支同修订关闭再开也必须使用新绑定。发出前和读回后都核对原绑定；前端切换页面或拿到新绑定后丢弃旧页。绑定过期报 PLAY_ARCHIVE_RETIRED，范围不符报 PLAY_SCOPE_INVALID，旧修订报 REVISION_STALE，生成中报 TURN_BUSY。

- `branchTree(H)` → {runtimeId,workId,sessionId,openingId,branchId,revision,branches}。ST、AT 列本工作区同作的存档森林，LW 列当前档当前开局的所有分支。节点为 {sessionId,openingId,branchId,parentBranchId,parentSessionId,forkTurn,forkSwipeId,turnCount,revision,active,updatedAt}。active 对应当前绑定，不是最后写入者。updatedAt 为保存时间；forkTurn 是父线切点，开场为 0，Swipe 从 0 起。根节点、无来源记录或无法仅从元数据证实的值为 null，不根据时间猜测。旧 JSON 无摘要且未打开时可能仅有身份，缺量字段为 null；不为补数扫描历史正文。切换 ST/AT 用 sessionId 重新读档；LW 沿用 switchBranch。ST 与 AT 的 openingId 为 null，树节点键使用 (sessionId, branchId)，不能仅以 branchId 去重。AT 从玩家楼分叉时 forkTurn 是该玩家轮，未生成回复不计入子线 turnCount。
- `historyPage({...H,beforeTurn?,afterTurn?,limit?})` → {runtimeId,workId,sessionId,openingId,branchId,revision,totalTurns,firstTurn,lastTurn,hasMoreBefore,hasMoreAfter,messages}。两个游标互斥且均不包含端点；不传取最新，beforeTurn 从指定轮向前取，afterTurn 向后取，始终按时间升序。limit 为 1–100 的整数，默认 30。轮号 1..totalTurns，开场为 0（不计入 totalTurns，占一个窗口位置）；允许 beforeTurn=totalTurns+1、afterTurn=-1。空页首尾为 null。上一页传 firstTurn，下一页传 lastTurn。
- 每轮保留同轮玩家和助手楼，不切开回复。ST 按连续玩家＋助手成组，独立楼单列；AT 按原生轮号，独立指令附在 afterTurns 对应轮，待发送输入不当作已生成回复；LW 按数据库轮号。messages 只交付 {messageId,role,text,turnNumber,swipeId?,swipeCount?,hiddenFromContext?}，正文是持久化文本，不包含检查点、私密演员输入、后台状态、面板执行权或请求账本。窗口限制按轮数，不截断单楼长文。已打开的 ST 与旧 AT JSON 使用当前档消息窗口；AT SQLite 按 position 主键范围读，LW 按分支和轮号索引读。首次开档、普通读档仍返回原快照；滚动翻页不应反复调用 playRead。
- ST 分支摘要损坏 PLAY_SESSION_INVALID；未登记的运行系统 RPH_02_RUNTIME_UNSUPPORTED；未授权字段 HOST_02_INPUT；游标、页长非法 HISTORY_RANGE_INVALID；绑定失效 PLAY_ARCHIVE_RETIRED；五维或开局、分支错位 PLAY_SCOPE_INVALID；修订过期 REVISION_STALE（丢弃旧页，重新 playRead）；未接入底座 PLAY_OPERATION_UNSUPPORTED。换档、换分支、重开后必须重取 H；禁止把不同绑定或修订的页拼在一起。

### 玩家回看本楼变化

余款在第一答从 30 变成 25，第二答没变，第三答又变成 10。此后点第一答，仍显示 30 → 25；点第二答显示本楼无公开变化。这里比较**当前分支保存的这条回复**的前后检查点，不拿相邻楼、最新余额或下一次主笔提示来补齐。

正式游玩时，若 `bootstrap.read().capabilities.turnStateChanges` 包含当前运行时，调用 `api.rpc('play', 'turnStateChanges', {...H, cardRevision, messageId})`。H 取上文的同一次历史绑定和字符串修订；`cardRevision` 取该快照的 `cardUiIdentity.cardRevision`，`messageId` 取选中的已存助手答楼原号，不传楼号、正文或作者字段清单。仅可信客户端按需读取，不扩展档案方法，不允许卡内调用。

返回 `{scope, revision, cardRevision, messageId, status, changes}`，四项身份与请求逐项相符（`revision` 对应 `expectedRevision`）。每项变化为 `{key, label, before, after}`，保留数值、布尔和文本类型。`changed` 有公开净变化，`unchanged` 表示已核的公开项目没有变化。`not-settled` 表示本楼未结，`before-unavailable` 表示缺少可核的前态，`unavailable` 表示没有可比较的公开范围；这三种情况均返回空数组，不能显示为没有变化。改写、切换或撤权时清掉旧显示，只有同一绑定、同一修订、同一作品版本且仍选中该楼时才能接收迟回。

首批限原生 AT：先核本支同版、实际开场和当前面板查看权，再依该版 HUD 明列的标量位置取两侧原值。模板私有根、未列字段、组合对象、由其他值拼出的显示时钟与面板差额均不作账项，不回传其名称或数量。版本不符的历史声明不能按新稿重认。这里的净变化不说明谁写入、哪次操作触发或玩家当时是否看过面板。没有写入、重算或执行脚本的入口。

### ST 历史候选浏览与分叉（v1.1）

可信客户端在 `bootstrap.read().capabilities.stSwipeHistory === true` 时使用认证 POST `/api/rph-0.2` 的 `service:'play'`。沿用上面的 B，不把此能力转发给卡内脚本；无需面板执行许可。

- `listStSwipes({...B,messageId})`：只读已提交助手楼。返回 `{messageId,revision,activeSwipeId,candidates:[{swipeId,active,revision,preview,truncated,available,variables,reason?}]}`。外层 revision 是当前存档版本；候选 revision 是生成、续写或改稿的正文修订字符串，旧档未记录则为 null。预览最多 512 个 Unicode 码点，variables 仅给 stat_data、chat、character、script 四域键数，不交付检查点原文。只有 available 为 true 才可分叉，不能用切换当前候选模拟浏览。
- `forkStSwipe({...B,messageId,swipeId,requestId?})`：swipeId 为零基整数。使用列表对应存档修订，新建独立 sessionId/branchId，保留至该楼（含），恢复所选检查点、变量、正文与该时点世界书副本；不改原档、不生成。回 `{runtimeId,workId,sourceSessionId,sessionId,branchId,messageId,swipeId,checkpointIncluded:true,generated:false}`。建议传唯一 requestId，同一来源、切点、修订及请求重取原回执。分叉本身不切档。按回执身份调用 `playRead` 可预览新支；原档仍为当前档时，跨档预览不签发 `archiveBinding`。要进入新支，调用 `playOpen({runtimeId,workId,sessionId,branchId,intent:'resume'})`，确认返回快照和 `archiveBinding.scope` 均与回执身份一致后，再用新绑定访问世界书和历史。
- `TURN_NOT_FOUND` 未提交、非助手楼或不存在；`ST_SWIPE_INPUT` 下标非法；`ST_HISTORY_CHECKPOINT_REQUIRED` 缺少可信候选检查点，仍可预览；`PLAY_ACTION_STALE` 过期修订或原卡变化；`PLAY_SCOPE_INVALID` 错作用域；`PLAY_ARCHIVE_RETIRED` 绑定已失效；`TURN_BUSY` 生成、结算、编辑、关闭或分叉在途。遇忙等完成后重新读取，不自动切换或重放。

### ST 单删和后续结算

`sessionManagement.deleteMessage({runtimeId:'sillytavern',workId,sessionId,messageId,mode:'single',expectedRevision})` 需要当前存档的非负整数修订。删除后仍保留的楼层按[已有的结算记录重算](../../compatibility/st-compat/settlement-replay.mjs)。声明式回复只改正文不抹去其原有赋值；多个候选不能只重算当前显示的一条。

此处的 `ST_HISTORY_CHECKPOINT_REQUIRED` 表示无法可靠重建删除后的状态，整笔单删未执行。保留原档；需要改线时，可从有完整检查点的早先楼层另开分支。不要自动改为截断后续消息。若未收到操作回执，先重读原档，核对修订和目标消息是否仍在，不将断线当作明确拒绝。

### 双端隔离帧挂载

主文档保持禁用动态求值。把空 iframe 插入可信页面后调用 `const dispose = await window.RPH02StageFrames.mount(iframe, lease, html)`；html 为客户端准备的完整隔离文档，按 `lease.mode` 选择自身 CSP 和分组桥模式。不要给外层帧设置 srcdoc（会继承父策略），不要把脚本插入主文档。加载器只保留 `allow-scripts` 和可信挂载者对普通表单面板、独立文档指定的 `allow-forms`，不带 Referer，访问同端口独立 localhost 站点；该站点只交付无数据空壳，拒绝 Cookie 和 Authorization。HTTP CSP 再施加不透明源沙盒，仅兼容帧可动态求值、加载本地 Blob 脚本及 Worker。两种模式均允许文档在本地处理表单校验与提交事件，均禁止表单导航（`form-action 'none'`）、直接联网、宿主存储和同源权。卡脚本专用帧不接受 `?localForms=1`。

载体向精确主源发 `st.stage/ready`；主页面校验来源窗口、不透明源和一次性 frameId，经子帧移交的 MessageChannel 单次下发文档，随后关闭端口。挂载完成仅表示已交付文档。业务桥另按 `st.stage/v1` 绑定楼层、Swipe 与档案，禁止传入认证票、供应商配置、其他存档、原生接口或宿主路径。资源与计费仍走独立代理。切档、撤权或切模式时，宿主作废待领地址并通过认证事件流销毁已挂载帧；断流同样销毁。前端换楼、切候选和卸载时须调用 `dispose()` 并关闭自己的业务端口，重读快照后重新申请，不能回退到放宽主文档策略。

## 同一份 AT 存档中，改一条世界书会改变哪次请求？（仅受信本机）

对已结清的原生 AT 档案，在启动进程内调用 `mounted.host.compareAtReplay(input, {signal})`。输入如下：

- 从同一份 `playRead` 取五维 `scope`（memoryScope 的 workspaceId、runtimeId、workId、sessionId、branchId）和 `expectedSaveRevision`（revision 字符串）。
- 从该作品的 `workshopCardRead` 取 `expectedRevision`（草稿 revision 数字）、`expectedSourceRevision`（正式底本 sourceRevision 字符串）。两个字符串都须是原样返回的十进制版本号。给出下一句 `text` 和 `patch: {entryId, before, value}`，只替换唯一且原文相同的世界书条目正文。

每次核验可见作品、草稿与存档读取权。在隔离目录对同一个保存点做两次原样对照，再做一次单改。使用内置固定回包，不触发正式供模、授权变更或正式存档写入。`completed` 仅报告实收差异，不表示正文变好；两次原样不同则返回 `unstable`，不运行第三组。来源改变须重读，不可改用最新档替代。返回值、取消、排空和错误处理见[隔离回放实现](../../workshop-auto-playtest/at-replay.mjs)。不向网络、页面或插件注册，外接 AT 运行端口不提供此方法。

## 体验试玩与本局授权（ST / AT）

在已认证的工坊入口用 `workshopTrialOpen({source:{runtimeId, workId}, engine?, expectedRevision?, expectedSourceRevision?, openingIndex?})` 打开当前草稿。开场编号按正式入口，省略时走引擎默认。沿用 `workshopTrialRead / Submit / Action / Cancel / Close`，传 `{trialId:trial.id, request}`，请求用**试用**快照的 runtimeId、workId、sessionId，带 branchId 时必须与本支相同。发送与修改携带各自的 requestId；只查原号，切勿在不明状态下重发。正式 playSubmit 不能代发。

- `trial.source` 仅溯源。`cardUiIdentity` = 本局 {workspaceId, runtimeId, workId, cardRevision}，workId 等于 trial.id。用原 /ui-capabilities 的 read、decide、revoke 及原确认流程。敏感能力不复制正式允许，也不自动绕过源卡拒绝；在本局显式决定后重读试看实际编译与 cardCapabilities。关闭、重新打开或更换作品不迁移本局授权。
- 体验试玩的 `archiveBinding` 带 bindingId、scope、bindingKey、methods:[]。仅用于当前试玩的舞台、面板生成及工坊预检；该身份没有正式档案、记忆编辑或其他作品的读写权。面板资源、命令与脚本须核本局引擎、版本、会话及相应能力；局已关闭或授权被撤回时原资源不能继续使用。没有有效权限不能自行打开脚本、网络、自动发言或模型调用。
- 试用产生的模型调用沿用原供应与计量规则，并非免费调用。模型选择与实际交付的核对方式见[隔离试玩实现](../workshop-trial-play.mjs)。

## 工坊预检与正式组包对照（v1.1）

`bootstrap.read().capabilities.workshopPrecheck` 为可用的 runtimeId 数组。仅在列表包含当前引擎时，向认证 `/api/rph-0.2` 发送 `service:'workshopPrecheck', method:'compare'`。`input` 只收 `{bindingId, scope, cardRevision, expectedRevision, text}`：从**同一次**工坊试玩 `playOpen` / `playRead` 取 `archiveBinding.bindingId`、`archiveBinding.scope`（工作区、引擎、作品、会话、分支）、`cardUiIdentity.cardRevision` 和字符串 `revision`；`text` 为拟发送的非空纯文本。

候选是当前试档绑定的 ST 同进程原卡或 AT 作品版本，未采纳的编辑器改动须先作为独立候选打开试玩，不能借已有档案代测。服务端固定同一份可见历史、输入和条目；不接收替代历史、草稿正文、授权、记忆或模型参数。左栏复用工坊默认快检（历史与输入按换行拼成样本，默认 4096 估算 token、一次追加递归，不按 UI 前 80 项截断）。右栏取 ST 隔离会话在模型授权点之前生成的请求或 AT 当前档正式主笔干跑，按请求位置而非编辑顺序列出。ST 读取本档游标、全局书与生效预设；AT 只取主笔可见条目和本档隔离记忆。无模型调用、插件事件、授权写入或存档提交。

### 返回值和展示顺序

`{scope, cardRevision, revision, readOnly:true, matched, quick, authoritative, differences}`。展示前先核对返回的作用域和两项修订，再看 `authoritative.blocked`。**组包受阻时，空数组不代表零命中。** `matched` 只表示本次静态对照未发现差异。

- `quick`：`hits`、`overBudget`、`budgetTokens`、`estimatedTokens`、`invalidKeys`（快检正则报错的条目 ID）、`historyMessages`（不含拟发送正文）。
- `authoritative`：`hits`、`omitted`、`history`、`budget`，按需带 `recursive`、`blocked`。条目 `id` 为字符串。正式 `hits` 按交付顺序，含 `messageIndex`、`reason`、`recursionIteration`（直接命中为 0）。ST `budget` 记录 `context` 和可得的 `worldbookLimit`；AT 保留主笔设定预算。缺失为 `null`，本地估算不代表供应商计费。
- `differences[]`：`{kind,cause,evidence,id?,capability?,state?,…}`。`cause` 为 `recursive_depth`、`budget`、`history`、`pending_capability` 或 `execution_env`。`quick-only` / `engine-only` 指单侧交付；`order` 只比较双方共有条目的相对次序，`firstIndex` 从 0 起。
- `limit` 比较两边的世界书限额，即使未截断也单列；`quick-limit` 是估算超限，`engine-limit` 是实际拒绝或推迟；`context-window` 标识 ST 裁掉消息，`window` 标识 AT 历史或记忆取舍。
- ST 和 AT 原卡出现未解释的快检独有命中时，只扩大相关条目的扫描深度再组包，复现才标 `history / matched-with-full-window`。辅助复算受阻时看 `authoritative.history.probeBlocked`，右栏始终保留原始结果。
- `capability` / `template` 只提示能力和执行条件，不提供授权。即使获准也不运行事件脚本。ST 遇到需要执行的模板返回 `blocked:'ST_EJS_DYNAMIC'`；AT 沿用正式隔离模板求值。`blocked` 也可为 `ST_CONTEXT_BUDGET_EXCEEDED`、`CONTEXT_EXCEEDED`、`SETTING_CONTEXT_EXCEEDED`、`ST_MVU_DENIED` 或原模板错误码。

### 请求拒绝

`HOST_02_INPUT` 参数不合法；`PLAY_SCOPE_INVALID` 作用域不符；`PLAY_ARCHIVE_RETIRED` 已切档；`REVISION_STALE` 卡版本或会话修订过期，重新打开或读取后再比；`TURN_BUSY` 当前操作未结束。AT 未结算或记忆视角变化沿用 `atDryRun.inspect` 拒绝语义。网关在返回前重核绑定。

## ST 作者面板：逐次、本卡会话与默认放行

`bootstrap.read().capabilities.stPanelGeneration === true` 表示同进程宿主提供认证 `/api/rph-0.2` 服务 `stPanelGeneration`，不表示已授权。仅可信客户端适配 `TavernHelper.generate`。帧只能提交提示正文，不得取得会话票、审批参数、模型配置或通用 RPC。不要转为 `playSubmit`、自动发言、后台 `script.generate` 或 `invoke_model`。后台 `script.generate`、`invoke_model` 批准均不能代替面板生成许可。

面板短提示、按本档上下文生成、独立应用对话都按发起时核验的档案与分支计量，试玩与正式档分开。每次实际调用以宿主签发的报价 `requestId` 为独立 `roundId`，阶段为 `panel.generate`。会话累计包含这笔用量，但不计入主聊天本轮，也不增加聊天楼。用量洞察开启时，有实报的调用计入对应会话及七日统计。未报告的用量仍未知；未派发的报价、拒绝和旧号重放不产生用量。旧记录没有档案依据的不归入当前存档。

### 面板只发送独立提示（不带本档上下文）

1. 从当前 `playOpen` / `playRead` 原样取 `B={bindingId,scope}`（`archiveBinding` 的 ID 和五维作用域）。以 `prepare({...B,cardRevision,expectedRevision,messageId,panelIndex,sourceEntryId,prompt,maxTokens})` 申请报价。版本取 `cardUiIdentity.cardRevision` 与字符串 `revision`。面板必须来自已启用的助手楼 `stShellState.display`，主面板序号 0，追加面板从 1 起；没有 `sourceEntryId` 时传 `null`。`prompt` 只允许非空文本，`maxTokens` 为可信 UI 选择的 1–4096 整数。
2. 返回 `{requestId,expiresAt,card,terms,inputBytes,inputTokensUpperBound,billingNotice,authorization}`。以本次 `authorization` 为准：`default`（全兼容）、`card`（本卡明确允许）、`session`（会话额度内）可省略 confirmation 直接 generate；`once` 须逐次确认。即使已有默认许可，可信 UI 也能用 `approvalScope:'once'` 强制本次逐次确认。拒绝的卡不发报价。展示卡档、待发送的原提示、`terms.modelSelection`、`terms.maxTokens`、费用提示。用户明确同意后，由客户端 POST `/desktop02-approval`，提交 `{kind:'st-panel-generate',capability:'panel.generate',card,terms,allow:true}`，原样使用本次返回值。拒绝则 `revoke({...B,requestId})`。报价仅驻内存 120 秒，重新申请需先取消旧报价。
   - 严格模式或关闭全局放行时，若玩家选择本卡会话，准备时加 `approvalScope:'session'`，收到 `terms.scope:'session'` 后照常审批并生成。首次必须确认；后续普通 prepare 在同一档、分支、卡版、书、主模型和不高于已确认的单次 Token 上限内免重复确认。仅驻内存，切档、冷开、切模式和授权变更清除。`revoke(B)` 清除会话授权并中止在途任务，本次绑定退回逐次确认；`cancel` 只取消当前任务。
3. `generate({...B,requestId,confirmation})` 只消费一次，成功仅返回 `{text}`。提示与目标由宿主保管，不接受覆写。撤权 `revoke({...B,requestId})` 或取消 `cancel({...B,requestId})` → `{status:'revoked'|'cancelled'}`，同时中止在途请求。切档、关闭、卡版本、存档修订、面板授权、世界书摘要或主模型变化均使原票不可用。模型调用开始后，取消、断流和超时不保证供应商未计费；禁止自动重投，重新请求须重新 prepare。
4. 仅发一条 `user` 文本，不附历史、变量、工具、系统消息、连接或密钥。输入上限 8 KiB，按 UTF-8 每字节一单位保守限制为 8192 个输入 token（仅正文，不含供应商封装）；输出最多 16 KiB，并向模型硬传 `maxTokens`，复查供应商用量，缺用量时按字节保守限额。单次 15 秒，不自动重试，不接受工具或截断结果，不保存生成正文、不修改变量。返回值仅作不可信文本，不作 HTML 或指令执行。

拒绝码：`HOST_02_INPUT` 未知字段或格式不符；`PLAY_ARCHIVE_RETIRED` / `PLAY_SCOPE_INVALID` 当前档已变；`ST_AUTHOR_PANEL_SCOPE` 非当前助手面板；`ST_PANEL_GENERATE_INPUT` 非合规纯文本；`ST_PANEL_GENERATE_LIMIT` 超预算；`ST_PANEL_GENERATE_MODEL` 主模型不可用；`ST_PANEL_GENERATE_DENIED` 缺少独立确认或面板已关闭；`ST_PANEL_GENERATE_STALE` 报价过期、已使用或目标变化；`TURN_BUSY` / `ST_SESSION_BUSY` 发送、结算或面板任务冲突；`ST_PANEL_GENERATE_CANCELLED` / `ST_PANEL_GENERATE_TIMEOUT` 已中止；`ST_PANEL_GENERATE_FAILED` 未取得可交付的完整正文。错误不透传上游详情。

### 独立应用自带对话（ST 的已签文档或分组内页）

例如，作者让玩家点结束直播，由应用生成本次的结束语，再由玩家确认结算。对话由该应用提供。宿主不补聊天、人设、私记或工具，不增加主聊天楼，也不据生成结果改账或覆盖开场。试玩和正式档分别沿用各自的归档与审批。

- 仅全兼容下本次签发的独立文档、分组中的独立选择器应用可收到 `prepareFrame` 的 `applicationText:true`。可信挂载者核对当楼面板、源、绑定和内页，内页只读[公开占位与返回格式](../../compatibility/st-compat/author-app-text.md)。一次当前可见内页的真实点击或键盘确认，最多提交一份独立文本；重开、后台、程序点按和同操作的流式回退不能发起第二次请求。媒体服务不在此范围。
- ST 独立文档要使用应用服务时，`stStage.prepareFrame` 在原 `appId/digest` 之外同时给出该文档当前所在的 `messageId/panelIndex/sourceEntryId`。同一文档在多楼出现时逐楼核准，不可交换租约。仅给 `appId/digest` 的原挂载照常显示、保存，但不能用来发起应用生成。分组仍用原三项来源，限唯一启用的显示规则中的单个选择器内页。来源号可以是原作的空字符串，不能改成缺省值；停用的副本不参与匹配，同号多条有效显示规则仍拒绝。
- 可信客户端调用 `stPanelGeneration.prepare`，以 `application:{frameId,body}` **代替** `prompt/maxTokens/context`，其余档案及面板字段同上。`frameId` 来自本次挂载，`body` 是解码后的消息对象。只使用已选主模型；报价的 `terms.application:true`、`inputTokensEstimate`、`inputBytes` 及 `terms.maxTokens` 对应该次原序消息和实际容量。确认页用 `prompt` 展示带角色的完整应用请求，不得宣称这是单段用户提示。页面不收地址、请求头、真实配置或凭据。
- 沿用本卡的面板生成授权和拒绝；需确认时展示消息与费用。选择本次游玩免问时，以本张报价的 `terms` 加 `scope:'session'` 审批，`generate` 另传 `approvalScope:'session'`；不重报、不扩大本次额度。只在该绑定、同面板来源和同主模型配置内复用，不与普通短提示互授。未指定范围为单次。关闭、换档、撤权、取消或模型配置变动后不交付迟到内容。仅完整 stop 的纯文本可回原内页，计量仍为 `panel.generate`，未报费用未知，失败与丢回执不得自动重试。

### 独立应用配图和原地回看

玩家在「配图」选择服务并启用后，已签发的 ST 独立应用可以沿用该服务。直播画面用原来的图片位置，文件型请求取得图片文件，由应用自行压缩、保存到本档。取到文件不表示作者相册已保存。视频、普通外链、通用脚本和主聊天的附件都不在此授权内。

- 沿用上述当楼来源、活动挂载和档案核验。只在服务已启用、配置及凭据可用且面板生成未关闭时给原应用公开的图片能力标记。标记没有凭据或授权效力，已有作者设置不改。应用请求的地址仅识别[本地图片格式](../../compatibility/st-compat/bridge/author-app-image.mjs)，不发往该地址，不接受作者指定的服务、请求头或模型切换。
- 若临时配置失效或配图服务关闭，允许生成的本地应用在本档、当前卡版本、楼、面板和原入口已存有可用图片时可读到只读相册标记（`imageReadOnly:true`）。原作可据此按原参数重建地址；只读标记不改变图片身份。缺图、同描述不同参数、未决、其他档或来源都不代配。只读挂载即使服务后来恢复、应用提供普通标记或声称是刚收到的图，也不能请求购买；生成新图须重开应用并按原流程确认。关闭本卡面板生成仍优先。
- `prepare` 的 `application:{frameId,image,readOnly}` 代替文字消息。宿主重新解析图片请求；旧图引用、相册和无当前玩家操作的读取只查已存结果，返回 `{status:'attached',image}` 或明确未找到。新图仅限当前应用的本次玩家操作（含同次已确认文字的返回）。一次只请求一张。宿主按服务合成实际描述及支持的参数，不另调用提示词模型。报价 `terms:{application:true,billable:true,image:{provider,model,width,height,count:1,notices}}` 和 `preview` 给可信确认界面；不支持的参数调整在确认前说明，不能用文字授权确认图片。
- 消息随刚取得的文字回复插入图片时，可信挂载可以把本次文字报价号作为 `application.inlineReplyId` 一起提交。该号不交给应用。仅同次玩家操作、同一已签发挂载上实际返回的完整原文，与图片描述逐字相同或完整位于开头且紧跟 `, ` 和非空补充描述，才允许这张内联图单独报价一次；限可复用的无种子文件请求，不接受截尾、猜词、重试或绕缓存。后续操作、关闭、撤权及重挂不能续用。即使同场普通配图已免问，内联图也要玩家明确确认。缺证或已取过的内联图只读，不因打开历史或刷新而付费。
- 首张须单独确认。确认结果 `{approved:true,image:true,scope:'once'|'session'}`；默认仅本次。仅玩家选择本次游玩免问时，同一档案绑定、同一来源和同一生图服务配置与用量规格可复用；新挂载不得继承别的应用或旧配置授权。停用、换配置、撤权、换档和取消使在途结果失效。按现有媒体超时处理，不自动重试。作者仅得验证后的栅格，不得报价、预设或密钥。
- 向服务派发前在本档媒体附件中按应用来源和图片意图登记原号。未取得可靠回执的原图不重发，费用未知，不能以换请求号、回看或作者自动重试再次消费。存入成功后才返回；同一图重开、重看均读取原文件，不产生新费用。面板本地存储中的该格式图片地址以本地只读引用持久化，不保存地址中的认证形字段。整库、单档迁移沿用媒体和应用各自的本档归属，既有普通附件和面板数据格式不变。

### 面板按本档上下文生成（仅 ST，单独逐次确认）

例如开场面板可把玩家刚选的职业作为临时消息交给本档模型。调用本身不增加聊天楼，返回的文本也不会自动覆盖第一楼。作者随后调用消息编辑时，仍按编辑权限独立处理。报价绑定当前主模型及所选提供方的配置修订；即使模型同名，提供方配置变化也需重新确认。未报告用量不等于免费，不用字节数代替实际 token 数。

    TavernHelper.generate({
      injects: [{ role: 'user', content: '我选了园艺社。', position: 'in_chat', depth: 0,
        should_write_to_chat: false, should_scan: true }],
      should_stream: false
    })

只接单条、非流式、不写入聊天的临时用户文本。显式传入 `should_write_to_chat: false` 时，省略 depth 按 0，省略 should_scan 不将临时内容加入世界书扫描。旧 before_char 兼容同一深度，不在角色描述前增加系统消息。若按新版助手省略写入键，只接受 `position: 'in_chat'`、显式 `depth: 0` 和布尔 `should_scan`；请求写入、键值不明或混合输入均在报价前拒绝。generateRaw 不使用本档计划，额外角色、自定义供模或流式请求不能降成裸提示。

本页 TavernHelper.generate 成功收到正文时，除原返回值外，仅向仍挂载的本页发送一次 `iframe_events.GENERATION_ENDED(text, localId)`。localId 仅标识本页调用，不是宿主请求号、写入凭据或主聊天事件。取消、失败、撤挂不通知。监听失败不重发；改写原文或变量另核权限。[接口来源与独立实现](../../../docs/third-party-licenses.md)见面板图鉴与生成一节。

- 可信端将 normalizePanelGenerateArgs 的结果整体传入 runStPanelGenerationBridge。新形状为 {content,context:{mode:'chat',shouldScan:boolean}}。prepare 使用原绑定和面板身份，传原文 prompt 和 context，不传 maxTokens 或会话升级。宿主按同一份会话计划报价和发送，见[面板生成的准备与执行](../st-panel-generation.mjs)。本次调用可以使用卡片、人设、可见历史、预设及按规则选出的世界书内容。没有聊天工具，不注入额外个人偏好或私人笔记。源配置不再匹配时丢弃原票和迟到结果。
- 返回 authorization:'once'、terms.context、整包 inputBytes 与 inputTokensEstimate、terms.maxTokens、billingNotice。展示临时文本、作品、模型、使用范围、扫描选项、估算与费用，再逐次确认。原裸提示的自动授权、会话和旧票不适用。面板只拿到生成的字符串，不获得组包、密钥、审批凭证和模型选项。公开给面板前仍须警惕回复可能引用历史。
- 采用当前预设和所选模型的实际容量规则；不套用裸提示字节数或 15 秒总时长。确认前报价 120 秒有效。发出后按本次连续 90 秒无模型进展中止；正文、推理或原生工具实际增量才算进展。取消/断流不重投，完整结束且无工具才可交付。ST_PANEL_GENERATE_CONTEXT 表示不能完整执行该输入语义；ST_CONTEXT_BUDGET_EXCEEDED 或 MODEL_OUTPUT_CAP_INVALID 表示本次材料和输出要求无法放进当前窗口。

### 从作者面板选择已有开场（ST）

当前仅有助手开场时，已签发的普通面板可在玩家点击后调用 `setChatMessages([{message_id:0,swipe_id:n}])`（可带空选项），或用 `getContext().swipe.to` 指定同一开场下标。按[面板隔离契约](../../client/runtime-shell/st-panel-contract.md)复核来源及激活，可信端以本档 `expectedRevision` 和原有 `message:swipe` 切换已有槽位。没有新 RPC。下标越界、携带改文或混入其他操作不能走选择路径，不能用选择请求取得生成、编辑、读其他候选或写变量的权利。

### 把面板生成结果用作第一楼（ST）

生成许可只允许取回文字。如果原面板随后用 `setChatMessages` 写入刚生成的开场，可信客户端先展示确切正文和变量变化。玩家可保留原开场或单独批准一次替换。不需要再次生成，不向面板发放消息编辑、变量或通用 RPC 权限。

适用范围：当前存档只有原始助手开场，原卡脚本、当前面板和存档绑定仍有效；本面板刚完成上述本档临时消息生成，返回完整原文。仅接一条 {message_id:0,message}；允许原行未变的 name、role、is_hidden、extra 和原始空 data，refresh 为 affected（默认）或 all。此处空 data 请求初始化新开场，不是清除既有状态。初值和已启用的更新协议由引擎核定，正文不用作可执行代码。其它写入不能借这条路径落档；原有一般消息编辑接口仍无解析权。

可信客户端使用 play.playAction，目标含 runtimeId、workId、sessionId、branchId 和本次操作 requestId。payload 均含本轮生成号 generationId 和字符串 expectedRevision：

1. st-preview-generated-opening：只读返回 generatedOpening:{proposalId,text,changes}。changes 是按变量根分组的 {key,before?,after?} 列表，缺项表示不存在。正文和变化仅由可信页面以文本展示。提案不含批准凭证。
2. 玩家拒绝或关闭时用 st-discard-generated-opening（另带 proposalId），原档不变。确认时以 {kind:'st-panel-opening',proposalId} 请求 /desktop02-approval，随后 st-adopt-generated-opening（另带 proposalId、confirmation）。旧生成票、其他提案和改稿均不可用。只有消费一次批准、同源同修订复核、原子保存及读回一致，才返回新游玩视图和 adoptedGeneratedOpening:proposalId。结果不明时回原档核对，不重交。
3. 仅保留当前绑定的最近一次候选，换档、关闭、撤权、再生成或视图来源变化后不得采纳。审批票和原件身份不发给 iframe。与其他生成动作一样，明确传入错误分支时，先以 PLAY_SCOPE_INVALID 拒绝，不能消费当前分支的提案或审批票；分支相符时，ST_OPENING_STALE 表示原稿、来源或存档已变化；ST_OPENING_DENIED 表示没有本次写入许可；ST_OPENING_INPUT 表示请求不适用本开场。AT 与工坊试用不借用正式 ST 的发权。

### 已建档的单楼面板续玩（ST）

有些作者应用每次行动都更新同一楼。获得模型回复不等于写入。玩家核稿时能对照完整新正文、原账、按回复算出的账和作者另外申请的变化。只有最后确认才把整份结果写入新回复版本；上一版可切回。核稿本身不调模型。

仅限当前存档已建档的唯一助手楼、可核原始前像和版本链的 MVU、同一已签本地普通面板刚取得的本档临时消息生成结果。沿用上述四键、操作号、generationId 和字符串 expectedRevision。以下凭据都由可信客户端持有，不交给作者页面。

1. st-preview-panel-turn 另交原始 args：setChatMessages 的唯一完整第 0 楼助手行，保留原 name、role、is_hidden:false 与空 extra，仅 data.stat_data 交完整申请，选项仅 refresh:'none'。正文须逐字等于本次原答；若作者先按现文申请变量，按下一条处理。宿主校验后返回 panelTurn:{phase,proposalId,text,changes}；text 是完整原答，changes 列出所有有差异的根 {key,before?,generated?,after?}，缺项代表该根不存在。无法完整展示或重演则不写。
2. 仅当首笔仍是旧正文时，phase 为 stage。玩家同意临时预览后，用 st-panel-turn-stage 批准和 st-adopt-panel-turn 取得 stagedPanelTurn:proposalId。档案和修订不变，作者只收到 {status:'staged',saved:false}。同一页下一笔须另交 stageId（该 proposalId）、原答和与前笔完整相同的数据。不能重复过渡、改稿或把过渡批准用于保存。没有第二笔就没有存档变化。
3. 直接提交原答或接续过渡时，phase 为 commit。仅本次 st-panel-turn 批准可用于保存。st-adopt-panel-turn 只接 proposalId 与 confirmation，不重传内容。写入前复核面板、书、版本、授权和两套状态，保存并读回一致才有 adoptedPanelTurn:proposalId。关闭或拒绝用 st-discard-panel-turn 放弃当前提案；换页、换档、撤权、再次生成均不可续用。失败或结果不明先重开原档核对，不自动重发或补写。ST_PANEL_TURN_UNSUPPORTED 表示缺少可复核的完整前像或申请。此入口不扩大首次建档或通用消息编辑的权限。

作者可能在核稿前已经把新文和新状态画进页面。玩家拒绝时，可信端只向本次挂载的 onPanelTurnDeclined({ container, phase, isCurrent }) 通知未保存。phase 区分 stage 和 commit。提示留在该面板外层，保留作者页输入；玩家选择重读时先确认 isCurrent() 仍为真，再读原档。撤挂、异档、过期、授权服务出错或保存回执不明时，不能据此断言玩家已拒绝。作者页不会得到回调或重载权限。

### 保存本档资料笔记（ST）

已保存的单楼档重新打开时，作者可能用旧式 setLorebookEntries 更新停用的经历或线索。只接受本次普通本地面板读取过的本档绑定书、原作和当前都停用的原 UID，整批只改正文。不能创建、启用、重排、改底本或写到另一支，不调用模型。未保存的生成预览不能借用旧页面的读取资格。

以下均用 playAction 的本档四键、新操作号和字符串 expectedRevision。可信客户端保管来源、提案与凭据；不交给作者。

1. st-preview-panel-book 交 source:{cardRevision,sourceEntryId,panelIndex}、name 和 entries:[{uid,content}]。宿主从当前可读书校对，返回 panelBook:{changes:[{uid,name,before,after}],proposalId?}。无变化时为空数组，无批准、无写入。不能完整展示的输入整笔拒绝。
2. 可信端逐项比对本页读到的原文，玩家主动核稿并同意后，才用 st-panel-book-patch 及该 proposalId 换一次票。st-adopt-panel-book 只再交 proposalId、confirmation；放弃用 st-discard-panel-book、proposalId。开场、整书和其他笔的许可均不能复用。
3. 落盘前重核原授权、来源、档支、修订与确认内容；写后在本档读回所选条目的正文及停用位。仅成功后回 adoptedPanelBook:proposalId 与新修订。回执不明先重读，不自动补写。旧稿、其他回复版本和旧分支不变。

### 角色底栏改动（ST）

本档 playAction 使用四键、新操作号和字符串 expectedRevision。仅当前兼容态、获准运行的本地独立底栏可由可信端提交；开场、资料笔记、普通变量编辑和底栏核稿票不可混用。

1. st-preview-footer-state 提交本次挂载的 mountId、cardRevision、templateId、slot、field、刚读到的 before 和这次完整 value。宿主核对原声明、已公开根与存档，再按[逐叶约定](../../compatibility/st-compat/template-state-patch.md)返回 footerState:{changes,omitted,proposalId?}。预览不落库，未改动不发票。
2. 玩家逐项确认后，用 st-footer-state-patch 和 proposalId 换独立批准。st-adopt-footer-state 仅再交 mountId、proposalId、confirmation；取消用 st-discard-footer-state、mountId 与 proposalId。改动、未写入项和原值均由宿主保留，不从第二次请求重取。失效、取消或拒绝不得写入。
3. 提交前按原授权、作用域及修订复核。仅在当前回复一次保存并读回后返回 adoptedFooterState:proposalId 和新修订。回执未明先核原档，不重提。原聊天草稿、原卡及其他版本保持独立。

### 原卡本地建档（ST）

有的原作在玩家点击确认时依次写聊天变量、改第 0 楼正文、写同楼快照。宿主单独展示完整的表单正文，请玩家核对。保留原正文不撤销已完成的变量写入。三步都不生成，不自动发言。

- 仅本档唯一助手开场、当前签发的本地普通面板可用。可信点按通道收到聊天变量写入时，客户端为原 st-card-variable-write 附加 openingSource:{cardRevision,panelIndex,sourceEntryId} 和本支身份。宿主核来源，写成后以本次请求号为 setupId。提议与批准凭据均不交作者页面。
- 同一动作紧接的 setChatMessages([{message_id:0,message}],{refresh:'all'}) 由 st-preview-local-opening 提交原始 args、setupId 和字符串 expectedRevision，返回 localOpening:{proposalId,text,changes:[]}。核稿后 st-adopt-local-opening 只交同号、同修订、proposalId 和独立的 st-panel-opening 批准，不接受改稿；拒绝用 st-discard-local-opening 丢弃。复用原会话消息写入及读回，不换槽或重算变量。生成、换开场、跨帧、失效来源及撤权不能借用这条路径。
- adoptedLocalOpening 确认正文后，保留本次回调至紧接的同楼消息变量写完或回调结束，再按实存修订重绘。尾步用原变量动作附 openingContinuation:proposalId，限同一支和下一修订，一次有效。各步分开提交；尾步失败不把正文说成未存，不从旧页面补写。

**ST 动作的保存回执。** 生成和采用是两次不同的操作。采用本身不调模型，`modelInvoked:false` 不代表未写盘。若 `playAction` 已把会话候选交给存储，但写入回执丢失、正式读回失败或与候选不一致，返回原错误码及 `saveState:'unknown'`，停用旧会话快照。用原四键重新读取存档，核对修订、开场和状态；读取期间若仍在核实，等本次操作结束再读。不能自动重发生成、采用或其它编辑。若存储与会话已确认同一新修订、仅后续显示失败，返回 `saveState:'saved'`。提交前拒绝仍按原约定，不产生采用回执。

面向玩家的错误只说明可确认的状态和下一步。读回不符（ST_API_MESSAGE_READBACK）要提醒重开原档核对、不要重复提交；过期的档案绑定（PLAY_ARCHIVE_RETIRED）提醒重开当前存档。未公开的内部错误统一保留错误码，隐去原始错误消息、路径及内部组件名称。

## 三引擎剧场与 .dshcard（stageTheater v1）

仅登录后的可信顶层壳使用。`bootstrap.read().capabilities.stageTheater` 为 `{version:1,runtimes:['sillytavern','agent-tavern','cooperative-rp-runtime'],importDshCard:true,maxArchiveBytes:201326592}`，未接入的引擎不列出。沿用认证 POST `/api/rph-0.2`，`{instanceId,service:'stageTheater',method,input}`；成功取 value，失败取 error.code。不得转发到作品 iframe、脚本桥或模型。

### 播放一楼

- `playback({bindingId,scope,expectedRevision,messageId?,turnNumber?,openingId?,branchId?})`：前两项原样取当前 archiveBinding，expectedRevision 为快照 revision 字符串。五维作用域不可增删；LW 作品包的开局、活动分支从当前快照取得，若传则须与 opening.id、顶层 branchId 一致。至少给一项定位；两者均给时必须指向同一楼。轮号从 0（开场）起，只给轮号取该轮最后一条助手正文；指定 messageId 可选玩家楼。优先随历史窗口传轮号。拒绝系统、工具和非当前分支消息。
- 回 `{playbackId,revision,messageId,turnNumber,text,beats,frames,credits}`。仅取已发布给玩家的文本，不重跑卡片、模板、插件或模型。beats 按 text 的 UTF-16 半开区间排列，含 start/end/text/kind/speaker 及可选情绪、场景和声音提示；等长 frames 含 background、portraits、transition、bgm、bgmAction、sfx。无可用素材仍可纯文字播放。姓名、正文与署名只作纯文本展示。空拍直接结束。
- `lease({playbackId,keys})`：每次 1–64 个不同的本次帧资源键；回 `{items:[{key,url,mime,expiresAt}]}`，expiresAt 为 Unix 毫秒，60 秒有效。同源带登录 Cookie GET 返回的相对 URL；只允许 PNG、JPEG、WebP、Ogg、MP3、WAV。支持单段 bytes Range（206，非法 416），按区间流式读取；关闭或替换回放、切档、改楼时也中止在途流；nosniff、no-store、Cross-Origin-Resource-Policy: same-origin，无跨域授权。不得记录 URL。失效 410，未认证或跨源 401/403。
- `close({playbackId})` → `{closed:true}`。每实例仅保留当前播放；新播放、切档、撤回、改写、重生成等导致绑定或修订变化时旧租约失效。off → loading → ready → playing ⇄ paused → ended；迟到结果按 playbackId 和 revision 丢弃。用户手势后播放声音，跳转不补播历史音效，退出、切档或结束时停音并 close，绝不自动发送。

### 预览与确认导入

1. 大包首选认证 POST `/api/rph-0.2/stage-theater/import-preview`，Origin 同源、`X-RPH-Instance-Id: <instanceId>`、`Content-Type: application/octet-stream`，正文直接发 File / Blob，由客户端自动提供 Content-Length（上限 192 MiB，不接受未知长度流）。亦可用 RPC `importPreview({base64})`，限原 JSON 请求 64 MiB 内，无 Data URL 前缀。一次仅处理一包，独立线程校验，内存预览不写盘。返回 `{previewId,expiresAt,title,author,packCount,resourceCount,presetTitle,credits,warnings}`；展示全部署名和静态转换限制。新预览取代旧预览，五分钟过期，取消用 `close({previewId})`。
2. 用户确认后 `importCommit({previewId,confirm:true,usePreset:false})` → `{runtimeId:'sillytavern',workId,packId}`。凭证绑定本实例登录连接和已校验字节，仅消费一次；另建 ST 原生 PNG 载体的 CCv3 作品，先准备私有素材和署名，最后原子发布书架文件。卡体和预设不得夹带供应商密钥；预设和设置不生效，不执行脚本、不写授权。刷新书架后按返回身份 playOpen。中断不盲重提，先核对书架。两台设备首次安装逐字节相同的包会得到相同作品 ID，重复导入不覆盖原件。单档与 LAN 只传存档，需预装相同 ID 的原卡与完整素材；整库救援包含素材与署名。

错误：`PLAY_ARCHIVE_RETIRED` 切档重开；`PLAY_SCOPE_INVALID` 核对五维身份与开局；`REVISION_STALE` 重读；`TURN_NOT_FOUND / HISTORY_RANGE_INVALID` 重选楼层；`HOST_02_INPUT / STAGE_INPUT` 参数有误；`STAGE_DENIED` 无权或未确认；`STAGE_BUSY` 等待导入；`STAGE_STALE` 重新预览或播放；`STAGE_LEASE / STAGE_ASSET / STAGE_PACK` 检查播放与素材；`STAGE_IMPORT` 导入未完成。`DSH_ZIP / DSH_PATH / DSH_LIMIT / DSH_TYPE / DSH_INTEGRITY` 拒绝异常包；`DSH_MANIFEST / DSH_CARD / DSH_PRESET / DSH_PACK / DSH_REFERENCE / DSH_UNSUPPORTED` 核查格式、卡体、预设和依赖。

### 隔离面板的资源依赖

独立舞台用一次性帧装入宿主固定的 helper 库（Zod 禁用 JIT），不在每个快照的 `authorPanelLibraries` 复制大库；`readEntry` 字节和摘要不变。提供库不代表已注册状态 Schema。普通面板的静态 `@import` 按 css 声明；获准样式的相对依赖仅由宿主递归解析（最多两层样式导入、32 个依赖、8 MiB），仅内联样式、字体和静态图片。脚本切换 `backgroundImage` 复用原始声明中的 image，动态拼出的新地址不获授权。失败按 `error.code` 区分，资源诊断 `error.resource` 仅含 kind、可选上游 HTTP 状态、依赖深度与可选 stage，不回显 URL、解析地址或请求头。地址拒绝阶段：url（初始地址）、dependency（样式依赖地址）、redirect（跳转目标）、dns-policy（解析结果被公共校验拒绝）、dns-synthetic-range（公共校验仅按代理合成地址例外接受，面板仍拒绝）；dns-lookup 表示解析调用失败，错误码仍为 ST_PANEL_RESOURCE_FETCH。地址范围不能证明代理正在运行。

### LW 恢复来源与拒签定位

携带分支与提交 requestId 查已提交楼层，`requestEvidence.stageOrigins[]` 与该楼 `trace_json.stageOrigins` 同源。每项含 `stage, originRequestId, reused`，演员另有 `actorId, requestIds[]`（实际调度上下文 ID，不是付款凭证）。不同阶段可来自不同提交，早期缓存来源缺失为 null；不得按楼号、时间推断。`LW_PRIVATE_SPEECH_MISSING` 的 `error.speechDifference` 仅报告匹配路径、归一化长度和首个未匹配位置（从零计的 UTF-16 偏移），不提供原文。

### 桌面离线维护交接

内置游玩宿主的 Electron 发行壳通过原生「离线维护」菜单进入。仅主进程选择备份文件和确认操作；普通页面、卡片、预加载脚本不提供维护 RPC。原生维护视图持有一次交接的调用权：先销毁客体与游玩文档，等待独立宿主 `desktop02-maintenance-closed`，再发同编号 `desktop02-maintenance-run`。支持整库备份、确认还原、单档导出与预检导入、回滚本次运行最近的导入或还原快照、安全启动与确认退出安全启动。回环 Bearer 只存在于标准 Node 宿主内。操作失败也须等待维护端关闭，再以新票据、新实例冷开；未确认关闭、冷开失败、编号不符均不得重放。受外部生命周期监管的安装实例不能绕过原停机签收。

单档菜单以当前已打开的作品为准，未打开时拒绝。导出使用本机签发的当前档；导入从已选文件的有界头部取得来源档号，同引擎、同作品（LW 还需同开局），不允许包指定路径、工作区或作品版本。完整预检和提交使用同一回环维护实例。原生确认框显示目标档与分支数；无冲突须确认导入，有冲突仅显示计划允许的保留双方（keep-both-branch）或快照后替换（replace-with-pre-snapshot）。默认取消，超时失效；预检票据只留在 runner，提交前重核计划、文件与本地现状。回滚须再次确认。

### 独立脚本的本地 MVU Schema（v1）

仅对已核准的 card-script 帧提供本地注册器。兼容模式把固定版本的两个注册器模块说明符映射到同一客体内模块；不请求 CDN。直接调用 `registerMvuSchema(schema)` 只接受帧内 Zod 实例，先校验本档当前楼层。成功返回 `{protocol:"stage-schema/v1", registered:true, messageId}`（可由 `Mvu.schemaStatus()` 读取），仅代表本帧注册，绝不据此声称已存盘。状态读取为解析后的副本；默认值和转换只在客体运行，不因打开作品自动改档。显式更新 `replaceVariables / updateVariablesWith` 校验后仅提交 JSON，沿同档版本检查与 variableReceipt 确认返回。无效实例、解析失败或非数据结果拒绝，不覆盖原注册。

`SillyTavern.getContext()` 投影同档分支标识、聊天副本、帧内宏和事件，脚本挂载点是帧内楼层，非真实顶层 DOM。消息和变量事件来自已提交快照；不代理模型请求对象、全局变量或跨档脚本。切档或撤权销毁帧，注册随帧销毁。

## LWN 技术预览的分支与中断恢复

Windows 安装、便携与 Android 的活世界入口使用 `lwnPreview: { experiment: 'preview', bundled: true }`。`bundled: true` 仅供受信启动器加载随包的《末日边缘》四个独立开场，不能与自备 `additionalWorks` 混用。保留 `lwn/v1` 校园原作 `lwn-apocalypse-dorm` 和原档目录 `native/lwn-preview`，不接管开发联调各修订的 `native/lwn`。不读旧 LW 作品或用旧版代开。打开、冷读和分支不要求配置模型；发送时用当次已选模型目录中的上下文、输出能力与公共传输同口径。窗口变化时只在空闲时重开本地存储，不切换支、不发送旧输入。没有可核的上下文或输入输出空间相冲突时，在接纳前报错。

**随包更新不换档。** 同一部《末日边缘》的四个开场各保留原 `workId` 和 `source.id`。书架仍是原宿舍和四个开场；本次更新后，四个开场的新档使用带节目时间和人物自主规则的新稿。IP15 存档仍按原稿续玩、取回和分支。宿主将随包旧稿与受信启动方另行保留的修订一起交给专属宿主核验，不能以重复修订替换原件。更换上下文窗口或恢复整库后仍按同一规则选稿。

**区分同名存档的作品版本。** 当同一开场同时保留多份作品稿时，`library.listSessions` 只在核准的可用行返回 `workEdition`。`current` 表示与新开档相同的作品版本，`retained` 表示沿用旧版。双端共用存档名分别标为“作品现行版”和“作品旧版”；只有一稿、字段缺失或档案不可用时不标。`revision` 始终表示剧情修订，不能用来推断作品版本。打开存档仍用原档号，不能提交稿别来选择版本。

**多作品与不同开场。** 仅受信启动方可以给 `preview` 传 `additionalWorks`，每项都是已准入的完整作品条目，与专属宿主 `works` 同形。两种登记方式均未指定时仍只登记原校园。当前版本每个开场各用一个稳定的 `workId`；增加开场不替换原作，不按标题、相同开场文字或列表位置接档。重复编号、路径和不完整条目不能作为新作品登记。装配时固定这份目录，切换模型不改目录或修订。客户端沿用 `library.listWorks` → 按所选 `workId` 调 `listSessions/open` → 由打开结果取四键；不能传作品体、路径、修订或 `openingId` 选版。不同作品即使使用相同请求号，也只能在各自的档和支取回；某一档缺少对应作品修订时，不能用另一作品续填。此接口不授予外部导入、编辑或选择构建文件的权限。

**改稿后续玩。** 受信 `preview` 构造方可另传 `retainedWorks`，只装已准入的完整旧稿，每项须与当前稿同 `workId`、同 `source.id`、不同编译修订。书架和新建只用当前稿。旧档按目录登记和剧情库共同确认的修订选稿，切模型不换稿。备份还原存档，不从备份加载作品代码或自行选择旧稿。若原修订不在受信清单或两库不一致，该档列为 `unavailable:true,code:'LWN_REVISION'`，不能用新稿打开；保留原库，用包含该修订的版本在独立根还原。其他已有准入稿的档照常使用。

**预览的创作边界。** 装配 `lwnPreview` 时，`bootstrap.read` 的 `workshopHome.legacyLwUnavailable` 给出 `{code:'LW_PREVIEW_ONLY', message}`。活世界只开放登记的 LWN 作品。旧 LW 工坊仍可保存、重开草稿及读取历史发布回执；新发布、修改上架状态、试玩旧成品、旧 LW 包安装、向旧 LW 升维或采用均明确拒绝。拒绝发生在调用模型或写入作品前，已有同号回执先按原身份核对。`publicationCapabilities` 的 `canPublishImports`、`canStartNew` 和草稿的 `canPublish` 为假，客户端应直接显示原因，不引导玩家补齐已填的内容。在线备份中旧 LW 作品只列为待处理，不登记为能继续的存档。ST 和 AT 创作与采用不受影响。省略预览的旧版联调环境保留原契约。

**存档和备份归属。** 一个存档在会话目录和剧情库中各有自己的身份依据。公共入口仅在明确新建时，把工作区、作品、修订、存档号和登记根类别写入剧情库公共元数据；同档各分支仍分别按本支请求核对。已有档不得仅凭文件名自动补写凭据。工作区、存档或作品修订不符的剧情不能被打开、发言、分叉或签发原号回执；同一作品其他档不受影响。此记录不进入模型输入和玩家正文。

整库备份和还原来件均要在写入前核清目录和每一份剧情库，逐支核对原号、输入和已交楼层。父支复制进分支的旧楼不算子支新提交；真零楼、失败原稿及待核原号按原状态保留，目录未同步的已交楼仍由同号实楼裁决。缺件、错档和孤立回执报 `TRANSFER_LWN`。旧试验档未在新建时留下独立身份的，保留本机原路径与既有打开能力，不能靠同名、同修订、同一句话或同号认定能安全换机，整库迁移报 `TRANSFER_LWN_UNBOUND`。遇到此类错误先保全完整原资料，不要覆盖好档或凭空补造登记。

多人场景已交但只完成部分答复时，按本号返回 `partialReply:true`，与 `requestEvidence.committed:true` 并存；可继续，不能引导重发。明确失败才可带 `failedDraft:{requestId,text,turnNumber}`，只供玩家主动取回文字，未确认的另看 `interruptedRequest`。换支、关档和旧号查询不把另一笔当作本轮。

联调受信启动方用 `lwnPreview: { contextWindow, maxTokens, experiment? }` 装配原创宿舍。省略 `experiment` 或传 `p2b2r2` 使用默认版。联调时显式指定版本和独立的测试数据根，按下表注册基础作品。除 `preview` 外均只注册一个完整作品包。

| 受信版本 | 作品包 | 内容 |
| --- | --- | --- |
| 默认、b13 | `lwn-dorm.json` | 原宿舍 |
| b16、b17、b18 | `lwn-dorm-next.json` | 增加两名室友各自对老黄的看法 |
| b23、b26、b28、flow1、flow2、flow4、play、play3、theatre、theatre-guest、theatre-relay、theatre-parting、theatre-draft、theatre-continue、preview | `lwn-campus.json` | 保留原作关系、黄志强本人、会堂门口和观众席，以及可结伴的路线 `publicRoutes` |

其他版本拒绝启动（`LWN_EXPERIMENT`）。不把私人关系交给客户端。作品、客户端请求和进度查询均不能切换版本或指定文件。即使作品包相同，各版本也分别绑定自己的编译修订。跨修订打开存档返回 `LWN_REVISION`，原档保留。恢复同一测试档时使用原数据根和原版本。

所有 LWN 版本都由引擎决定下一次调用，公共供模层不对失败、空回或断流自动重试。每次实际发出单独按 `callId` 记录，归入原请求号及原支；上游未报告用量时保留未知。停止仍用原号。已提交只取回，失败不补楼，未决按下文恢复。

受信 `preview` 的上下文洞察沿用 `contextInsight.readSession({runtimeId:'cooperative-rp-runtime',workId,sessionId,branchId,scene:'lw'})`。最近 20 笔有用量的调用中，前台（`player`）计入主持 `host`，人物本人（`actor`）计入演员 `actor`。七日汇总按同一口径逐笔计，不按楼数计。岗位归类不改变模型输入、原调用身份和费用记录；旧账的 `assist` 仍为辅助，不猜测回填。缺报缓存不当作命中零。

`play` 和 `play3` 仅供受信新档，仍用 `lwn/v1`。按[实际接话与本人判读](../../cooperative-rp-runtime/lwn/play-contract.md)推进，不套用旧版按调用序号分配的机会。出发时和抵达后，同一个人可以收到不同的问题、分别作答；`delivery-read` 或 `contact-read` 只核对本人此次原稿，不能代替他人确认。入口纠正与人物重述分别计量。整轮共用取消信号，每次调用独立检查模型进展和上下文容量。

`play3` 直接沿用 `play` 的人物和历史规则，仅在[玩家入口](../../cooperative-rp-runtime/lwn/play3-contract.md)区分动作、说话、尝试、到达和追出。朝某处走不等于已经抵达。此选择只发生在引擎内；客户端仍发玩家输入原文，不能指定模型应当选择的动作。

`theatre` 只用于受信的新测试档，仍是 `lwn/v1`。按[前台与当事人交接](../../cooperative-rp-runtime/lwn/theatre-contract.md)使用 `player` 和 `actor` 两个阶段。前台可以直接写正文、确认玩家独自抵达、将可感知原文交给一位当事人。只有本人可以选择沉默或离场。按实际请求逐笔计量，不用旧版的调用次序判定交付。

`theatre-guest` 在独立新档中允许[同地初遇的人物接戏](../../cooperative-rp-runtime/lwn/theatre-guest-contract.md)，并包含[玩家查阅已见历史](../../cooperative-rp-runtime/lwn/player-memory-contract.md)。前台可以翻查旧楼，再将当事人自己的初遇原文和当前可感知的片段交给本人。人物拿不到玩家的整份历史。查询和人物交接沿用本次请求号，页面不新增身份或工具字段。

`theatre-relay` 在另一独立新档中支持[同伴确认共同抵达](../../cooperative-rp-runtime/lwn/theatre-stage-contract.md)和[同场熟人自己接话](../../cooperative-rp-runtime/lwn/theatre-relay-contract.md)。第二个人只收到第一人当面交给他的言行和自己的材料。两次 `actor` 仍属同一支、同一 `requestId`，各用各的 `actorId` 与 `callId`。最后一人失败时不提交半楼。

`theatre-parting` 只供受信启动方在独立数据根新建校园档。它沿用上述交接，支持回到旧地点和[分别前本人选定的私事](../../cooperative-rp-runtime/lwn/theatre-parting-contract.md)。本人最后一次接话时的打算，只有在玩家实际换场、本人留守后才成为经历。重逢时只有本人能接续；玩家视图、其他人物和历史页不显示这份私记。没有新增客户端字段或固定模型调用。原 `theatre-relay` 存档仍用原版打开。

`theatre-draft` 在独立新档中接受前台首次回复的一次完整原生 `handoff`。随附文字只作未发表的草稿，不展示、不送人物、不写入剧情或历史。交接仍须指向在场本人且摘录能唯一对应玩家原文，失败不补投。其他动作与正文混写、多个动作、截断或演员混写均不放行。旧档按原版本处理，客户端不能指定版本。

`theatre-continue` 只供受信构造时在独立空根开启。若首个完整的前台提议按专属契约未成立，丢弃提议及伴文，不改变位置、接触范围或人物所知；用原输入在原处再取一次无工具正文。两次 `player` 各有独立 `callId`，沿用本支同一请求号、取消与记账。只提交新正文一次，冷开按原号取回。取消、截断、上游结果未明和人物混写不走此路径，已成立的交接或移动也不增加调用。

LWN 生成中模型服务报错且本支原号已核失败时，`playSubmit` 返回 `MODEL_UPSTREAM_FAILED` 和固定提示，不透出半稿或上游原文；`playRead` 回 `terminal/failed`、`requestEvidence.committed:false`。无法核清保存状态时仍以 `saveState:'unknown'` 和原号核查，不能推定本次未执行。模型用量另核，未交楼不等于未计费。

在本机核对这类纯文本请求时，先按四键锁定当前分支，取该分支唯一在途的 `callId`，按同一分支读出最终请求，复核原号、路由及在途状态后再与传输正文比较。两次调用的岗位、人物和阶段可以相同，甚至不同分支的正文可以相同；这些都不能替代调用号与分支。请求查看器只验证传输，不授予人物知情权。

flow1 使用独立数据根新建校园档。两位室友都听到的问话可由各自回答；同伴先行、留在原处和已经一起抵达分别处理。[同行和接话规则](../../cooperative-rp-runtime/lwn/flow-contract.md)只在引擎内执行。常规调用至多四次，第五次只允许末位人物无工具判读自己的稿件。仍使用 `lwn/v1`，未确认公开的稿件范围、可选插话故障与同行依据不增加客户端字段。

flow2 沿用完整校园包，在独立数据根开新档。[人物只按实际收到的原话接续](../../cooperative-rp-runtime/lwn/flow2-contract.md)。玩家离开后，留在原处的人可能有一次单独行动的机会；这次调用按 `private-opportunity` 计量，不向玩家显示私下行动、来源或独立进度。

flow2 仍以四次调用为常规上限。除末位人物无工具判读自己的稿件外，还有一种情况可以用第五次：入口纠正后，同伴已亲自确认一起抵达（`player → player-format → actor → delivery-read`，结果为 `along`），且有实际到达后才能交付的后文。第五次只交给当地本人（`actor`）或现场（`scene`）；前者只能使用当次提供的 `speak`、`aside`、`silence`、`step_out`，后者无工具。未成行不送后文，末次不再追加判读或插话。整轮沿用原号、时限、取消与提交规则。

flow4 在独立数据根新建校园档，沿用 flow2 的两种第五次调用。同伴亲自确认同行、实际抵达并收到后文时，仍可由这位同伴接话；判读只交给写稿本人。普通接话有余量时，人物可[回看自己收到的旧话及后文](../../cooperative-rp-runtime/lwn/flow3-contract.md)，续答按 `actor-recall` 计量，不占第五次。完整结束且没有原生调用的稿件，即使有[独立的发言标头](../../cooperative-rp-runtime/lwn/flow4-contract.md)，也只能按原资格交本人判读；标头不进入正文，不代表公开或授权动作。公共入口不单独启用 flow3。

b18 和 b23 的人物先写自然正文，不提供 `speak`。常规每轮至多四调。只有玩家直接指定两人依次接话、前四调恰为入口、首人正文、首人判读成功、末人正文时，末人可用一次无工具的 `delivery-read` 确认自己的完整原稿。共用原轮次的 90 秒期限、取消和窗口预算，不增加续写机会。前台仍只展示已提交的整楼。b23 同一段当面交谈中的普通动作不打断已明确的双人提问，不跨移动或私话拼接受话人。

b26 沿用 b23 的校园和预算，话语与动作都可指明回应人。同行获准抵达后，当地人的公开答复也可按上述两位不同人物、两份完整原稿的条件由末人判读。把本次唯一可去的原址全名误填为新址，且原话中没有这个全名时，入口可在常规四调内用一次 `player-format` 重选原末段；不能换同伴、改地址或补发其他话。重逢时的换序线索只提供本地候选，不会自动认人。这些判断和未提交的材料均不展示给客户端。

b28 继续使用完整校园包，须另开数据根。入口可把同一对引号内的几句话分别交给不同人物。公开点名不限制其他人在场者听见，私话不发给未被告知的人。普通单人回应没有交付正文、完整停止且只写了本次提供的无参工具的单个空标记时，标记本身不触发动作。有余量才让本人再表达一次，仍在原四次调用内；该次计量为 `actor-format`，公开进度仍为 `model`，沿用原号停止和取回。

b17 中，人物有余量判读自己的表演时，直接交正文，再由本人确认哪些片段公开（`delivery-read`），这一席不提供 `speak`。没有判读余量时才保留原生 `speak` 供明确公开。每轮仍至多四次模型调用，沿用原请求号、计量阶段和恢复接口。

在 b13，入口收到完整但误写为正文的单个仿工具调用时，可在本轮剩余预算内重新选择一次。每次实际调用按同一请求分别计量。纠正过程仍只显示生成中，错误草稿不进入故事；停止沿原号生效。中断后的取回和分叉与默认版一致。

双端用 `playProgress({...Q,protocol:'lwn/v1',version})` 查询正在进行的原请求，首次 version 为 -1。LWN 以四键和 requestId 绑定，不传旧 LW 的 openingId。仅返回公共阶段 {stage:'waiting'|'model',version:0|1,elapsedMs}，不公开内部分工、调用次数、人物和未提交文本。请求不匹配或已结束返回 null；错支不得激活另一分支。结束与否只按 playRead(Q) 同号回执核对，普通快照增长、进度消失均不能确认提交或触发重发。

受信宿主显式启用预览后，双端以 `playStatus.protocol === 'lwn/v1'` 识别此路径。新档只创建一次。使用 `library.open` 新建时，随后用它返回的 `sessionId` 调 `playOpen`。冷续从 `library.listSessions` 选择可用原档。仅显式切支时给 `playOpen` 加目标 `branchId`。

人物可以沉默。原档同支同号核对得到 `terminal/completed` 且 `requestEvidence.committed === true` 时只确认“这次输入已保存，可以继续。”返回的剧情是当前页，可能已有更新的楼层，不能据末条消息断定该次输入有无回复，也不能因缺少助手消息而重发。

每次发送先核对所选模型的上下文预算。若模型目录声明的 `max_output_tokens` 低于预览的 `maxTokens`，在登记剧情请求及调用模型前返回 `MODEL_OUTPUT_CAP_INVALID`。玩家可换用合适的模型再手动发送。

**关闭页面后取回已确认失败的输入。** `lwn/v1` 在 `playOpen`、未指定请求号或查同号的 `playRead` 快照可附 `failedDraft: { requestId, text, turnNumber }`。只在当前作品修订、本档本支最后接受的请求确认为 `terminal/failed`、未提交、无活动或未决、仍在原末楼和原支修订时返回；楼号可以是 0。旧记录没有可靠顺序就不补猜。查其他号、已分叉、切支或接受新输入后，不能沿用旧提示。

仅在玩家明确选择取回时，按当前页代次、四键、修订、末楼和原号再读核实。无新稿时才允许把文字放进输入框；已有新稿先保护现稿，不自动拼接、覆盖或发送。它不是 `interruptedRequest`，不需要分叉，也不占用发送权。原号只查回执，玩家决定发送时另用新号。查询或取回不调用模型；失败不表示供应端未计费。

从打开或分叉返回的快照取 `runtimeId, workId, sessionId, branchId`，四键与 `memoryScope` 一致。两端用 `lwnScope(snapshot)` 在发起时冻结四键。发送加 `text, requestId`，查结果加同一个 `requestId`，停止加 `runId: requestId`，关闭沿用四键。普通分叉加已提交的 `turnNumber`，0 代表开局。分叉成功返回同档新分支快照。选模或识图期间也不能切支、分叉或关闭正在发送的档。跨分支迟到回执不得更新当前页。

进程中断后先核已提交剧情。已落楼只取回，未决原号保持 `unknown`。失去活动请求且有本支未决原稿时，快照附 `interruptedRequest: { requestId, text, turnNumber }`，分别为原号、原文和最后确认的楼号。原稿不加入剧情。只有玩家知晓重新发送可能另收费并明确确认后，才用 `playFork(lwnRecoveryFork(snapshot))` 从该楼恢复。宿主在分叉时核对 `interruptedRequestId`、原分支和楼号，失效时重新读取。保留原支，不自动发送。新分支只回填草稿，由玩家决定是否以新号发送。

自动或手动核对原号时，客户端的 `interpretPlayRecoveryOutcome` 仅在回执仍为 `unknown`、同档同支同号的中断原稿位于当前末楼且生成已停止时，额外返回 `recoverInterrupted: true`。它只表示可展示恢复入口，不代表已提交、可清除原号或可重新发送。双端仍须核当前打开代次并保留新手稿；不得把迟到的旧页覆盖到新现场。

## AT：只用玩家可读的本楼文字生成行动建议

状态提交后才会请求独立的行动建议。手动补建议使用原来的 `message:retry-stage` 与 `payload: { messageId, stage: "options" }`，只对当前分支最后一楼有效。两条入口都由服务端从当前作品版本和本楼修订取得公开正文，调用方不能提供替代文字。原卡舞台沿用阅读时的全局和本卡显示规则、身份与面板授权；不运行作者脚本，不重新签发面板或借用其他楼的显示结果。

手动补建议正在等答时，可用原作品、存档和 `runId: requestId` 调 `playCancel`。宿主只停止当前分支、同一存档代次仍在处理的同号补建议；错号拒绝，没带号不撤。停止请求本身不是取消回执：带原号 `playRead` 查到 `terminal/cancelled` 后，可以继续手输，迟到的建议不会写回。已经写入的建议不因迟来的停止而撤销，未明结果仍按原号核对。停止不撤回已出站用量，也不重算正文或状态。

只有插件明确关闭或实查没有消息改写能力时才使用静态正文。建议发送前和回写前复查存档、显示配置、玩家身份、授权和插件状态。没有可用的公开正文时返回 `OPTIONS_SCENE_EMPTY`；显示需要动态执行、来源或权限无法核准时返回 `OPTIONS_SCENE_UNVERIFIED`。首次处理将原因记在本楼建议状态中。两种情况都不回退到原始消息或隐藏信息，也不重发主笔和状态结算。正文、已提交的状态和自由输入不受影响。

开启行动建议时，若当前分支末楼的 `agentTavern.optionsSource` 是 `failed`，快照只对上述两种原因给出 `agentTavern.optionsFailure: { code }`。首次读取与冷开相同。关闭建议、更换末楼或补算成功后不再显示先前的原因。其他错误不带此字段；不转发内部错误消息、模型返回或原始诊断。

## 将工坊已采用的版本同步到指定存档

认证的 `POST /api/rph-0.2/workshop` 使用 `bootstrap.saveCardSync` 公布的方法与可用引擎。ST 仅在受信进程显式启用 `stAdoptionPreview: true` 且直接管理该引擎时提供。同一作品更新成功后，先预览差异，再按玩家选择同步到一份存档。ST 的应用和撤回都要看 `applied`，不能把收到冲突列表当作写入成功。参数、版本类型、回执及引擎差异见[存档同步服务](../save-card-sync-service.mjs)。

## 工坊会话与只读批处理

### 只制作一个开场

分步制卡用 `read_card_structure` 读取当前进度。第 2 步返回 `generation.fields: ["first_mes"]` 和 `generation.optionalFields: ["alternateGreetings"]`。只给一个开场时，向 `propose_card` 提交 `changes: [{id: "first_mes", value: "末班渡轮刚离岸，售票员递来一张没有日期的票。"}]` 即可。主开场不能留白，也不能只提交备选。

省略 `alternateGreetings` 保留原备选；如需设置，传入非空字符串组成的数组。明确清空才传 `[]`。修改沿用当前项目的审批规则，待审时不推进进度。保存后重读草稿，下一步按世界书和模板要求继续。是否制作状态栏与开场数量无关。

### 撤回分步制卡最近一次手动批准

先用 `agents.readEditState({sessionId})` 核对当前草稿。分步项目仅在最近一笔仍可撤回时返回 `edit:{canUndo:true,proposalId,beforeRevision,revision,summary}`。界面将操作绑定到展示时的提案和修订，调用 `agents.undoEdit({sessionId,expectedRevision,expectedProposalId})`，不能在点击历史消息时改用最新提案。旧式改稿会话仍只传 `sessionId,expectedRevision`。

分步成功返回 `undone:true,undoneProposalId,revision` 及重读的草稿。内容和手改权限回到该笔批准之前，修订继续增加，简报、对话、正式作品与存档保留。撤回首次完成的第四块后，须再次完成才可手动编辑；已完成后另一次修改的撤回不重新上锁。若未收到结果，重读同一项目，核对 `lastUndo:{proposalId,beforeRevision,revision}`，其中 `beforeRevision` 是撤回前的修订，`revision` 须是当前修订。不要自动重试。

分步撤回前，需先处理**同一引擎、同一作品**所有助手会话的待审内容（`CREATOR_PROJECT_BUSY`）和阶段停顿。另一个窗口有任务在跑或结果未决时不能撤回。撤回写入及回读期间，其他窗口不能启动这份稿的新任务或写入；其他作品不受影响。分步参数缺失、已被手改或其他写入替代、没有对应回执或已经撤回时返回 `WORKSHOP_COPY_STALE`，重新查看当前稿。只有原会话明确批准并写入的那一笔可撤；自动写入和旧稿的历史批准号不产生撤回权。前端不传批准来源或修改前的整卡。

分步项目正式采用请传 `source:{kind:'project',projectId}`。选择工作副本时也按项目完成情况核对；未完成报 `WORKSHOP_CARD_INCOMPLETE`。只有已有卡编辑会话可用 `source:{kind:'edit-card',sessionId}`。助手能查看或撤回分步稿，不代表可以把它当成已有卡采用；用错来源报 `WORKSHOP_ADOPTION_SOURCE`。

撤回第一块会回到已确认简报下的第一步，继续使用 `create_card_draft`；不能按修订是否为 0 推断新稿的制作步骤。已有稿仍使用 `propose_card` 改稿。

### 局部复核与审批

分步制卡首次提交世界书时，若待审项带有 `worldbookSelection: {entryCount}`，作者可以只保留其中几条。界面按原提案的条目位置列出选择，书头不参与勾选。复核时调用 `agents.selectWorldbookEntries({sessionId, proposalId, expectedRevision, keepEntryNumbers})`，使用当前待审项的 `revision`。`keepEntryNumbers` 从 **1** 开始，必须是无重复、非空且少于总条数的位置列表；它不是条目 ID，也不是 `diff` 路径里的零基下标。全选仍按原提案批准，全不选可退回。

已有 ST / AT 作品的纯追加组另给 `worldbookSelection: {kind:"append",firstIndex,entryCount}`。只在原始差异的唯一一行里取 `after` 数组（ST 的整本对象取 `after.entries`）；从零基 `firstIndex` 起的 `entryCount` 条是本次新增项。按原顺序展示，AT 用 `title/text/keywords`，ST 用原条目字段。上述同一筛选接口只收这批新增项内的一基位置，不是全书位置。差异仍保留实际路径和完整前后值；不要用书头、同名条目或显示序号猜测身份。原书发生修改、混入其他改动、不能核实保护副本时不提供该选择。筛选后按新副本号恢复，不复活弃选项。

筛选成功只把原提案换成一个新号的待审提案。返回结构同 `agents.pendingProposals({sessionId, proposalView: "diff"})`。重新展示实际差异，只有作者再确认才能用新号批准。筛选不调用模型，不保存草稿，不让原批准凭据转用于新提案。若重验不通过，保留原待审内容；丢失回执、会话或版本变化时，重读同一会话当前草稿和待审列表，不自动重试。

查看局部修改时，认证的 `agents.run`、`agents.pendingProposals`、`agents.readEditState` 可在原参数中加 `proposalView: "diff"`。返回的 `proposals[]` 省去每项的整份 `before` 和 `changes`，保留原有的 `proposalId/tool/summary/revision/highImpact/diff` 和已提供的 `blueprint`。按 `diff[].path` 展示实际改动；逐行 `before/after` 不裁剪，新增或删除可以只有一侧。世界书路径中的数组下标从 0 起。不要把缺失值当空字符串，也不要从展示数据重建提案。

不传该参数仍取完整提案；不支持的值在调用模型前拒绝。只需复核待批项时用 `pendingProposals`；`readEditState` 仍含当前整卡。显示方式不改变授权和审批准入，批准仍按原会话、原提案和用户确认凭据执行，宿主用完整原件核对冲突。

只需确认一项修改时，调用 `agents.approve({ sessionId, proposalId, includeDraft: false })`。仍需用户明确批准原会话中的这项提案。成功后照常返回 `status`、适用的 `draftVersion`、`diff`、体检等信息，不再额外读取和附送 `draft`。世界书编辑器应按返回的修订刷新目标页，不能把新修订号配给旧整卡。省略或传 `true` 保留原回执，提取类原本不附整稿的结果不变。非布尔值在审批前拒绝。丢失审批回执时，先查原会话待批项和当前草稿的对应条目，不能自动再次批准。

已有 AT 作品的基础字段走认证的 `POST /api/rph-0.2/workshop`，方法 `workshopCardPatchAtFields`，提交 `scope`、`expectedRevision`、`expectedSourceRevision` 和 `changes`，由[工作副本的 `patchAtFields`](../rph-0.2-card-working-copy.mjs) 核对版本与来源。与 `workshopCardRead` 使用同一授权，且不允许在新卡引导中绕过审批。保留初始字段原值，用最新草稿修订与原正式来源修订提交差量。成功后重读草稿，不能以新修订号重发旧整卡。

已有 ST 作品用同一认证接口的 `workshopCardReadWorldbookPage({scope,offset,limit,query})` 读首页。翻页时须同时传首页的 `expectedRevision:page.revision`。令 `item = page.items[i]`，从 `item.entry.selective` 读取副关键词过滤开关，缺失按未开启展示，不回填。只有作者明确切换时才提交 `workshopCardPatch({scope,expectedRevision:page.revision,ops:[{entryKey:item.entryKey,expectedEntryHash:item.expectedEntryHash,changes:{selective:true}}]})`，关闭用 `false`。修改副词不自动开启，关闭不清空副词；停用、常驻和原匹配逻辑保持不变。参见[世界书字段的读取与写回](../workshop-worldbook-fields.mjs)。

成功回执 `{saved:true,draftOnly:true,updated,revision}` 只表示工作副本已保存。按新修订重读；收到 `WORKSHOP_COPY_STALE` 或 `WORKSHOP_ENTRY_CONFLICT` 时保留输入，重新核对该行，不能自动重放或改存整卡。新卡引导仍走原审批。

工坊以稳定教程和对话历史开头，步骤分册、作者原话、工坊状态、资料、扩展目录和规划提示随轮追加。规划及待审批期间，写卡、里程碑写入与记忆提案返回可恢复的 WORKSHOP_PLAN_READ_ONLY。引导模式通过 tool_search 和 tool_invoke 按当前授权及草稿修订发现和调用扩展。提供附件或参考卡时可请助手，具备名字、描述和开场即可试玩，文本补丁仅在生成完成或允许手改时可用。
