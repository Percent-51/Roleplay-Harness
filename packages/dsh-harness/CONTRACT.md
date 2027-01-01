# 通过附件和参考卡按需读取创作材料

## 自主目标按立项时的工作稿续做

工坊 `/goal` 的目标检查点是独立候选稿。首次启动和冷开续做都在作者确认后、启动后台任务前，按试玩与合入时的同一规则重读工作稿：来源没有冲突、草稿修订与立项时相同、卡片内容与第 0 份检查点相同。只存里程碑也会推进修订，不能继续借用旧版授权。版本不符时报 `AGENT_DRAFT_CHANGED`，不开始制作，不替换目标或检查点。作者仍可按原号查看、取消，核对新稿后另行立项。

从试玩问题单立项时，目标在本机留存该问题所依据的版本凭据。启动、继续制作、派出复核及确认合入时，都用原凭据核对当前底本。同文同修订换了原件也会报 `AGENT_DRAFT_CHANGED`；在同一版上重玩、生成另一份问题单，不会让原计划失效。普通目标沿用原核稿规则，旧目标不从当下的问题单或目标文字补认证据。已写入的合入仍按原号和工作稿的合入凭据追认。

对这种已完成、尚未合入的目标运行模拟探针时，每一问发送前都按立项凭据核对底本和工作稿。首问发出后换了底本，已发生的用量仍记在原轮，下一问报 `AGENT_DRAFT_CHANGED`，不会拿旧问题继续试新稿。模拟只读所选检查点，不替换工作稿的试玩问题单。

宿主可提供内部 `captureBasis(scope)`，返回可深比较的版本标记。完整核稿前后标记必须一致。每次编辑或复核发出前，只有已知标记未变才跳过整稿重读；标记变化时重新核稿，单纯的底层文件改写不会作废同版稿件。没有该能力或标记为 `undefined` 时仍须完整核稿。第 0 份检查点与通过核对的标记只在本次运行中缓存。途中变版或无法核实时，目标阻塞并保留上次检查点，不把核稿失败当作工具报错重试。

AT 旧作同时看正式库登记和工作副本，ST 旧作同时看原载体、保留的导入源、采用版本和工作副本。自主新作看立项底稿与工作副本。没有可信文件版本的载体走完整核稿。文件印记只用于决定是否重读，不是审批、作品版本或授予模型的工具。

参考 DeepSeek Harness `841f76d3`（MIT）`packages/goal/goal-round-driver/src/index.ts`：异步等待后重新确认目标身份与修订再准入。工坊允许在目标之外手改或回滚工作稿，因此还须由本地草稿端口核对实际版本；目标号和阶段进度本身不能证明稿件仍有效。

### 中断后核对自主目标

复核通过时，先在同一份 `state.json` 中原子登记完成状态、复核证据、检查点和新的合入批准号，再结束 Ralph 循环和目标总账。任务退出前不可合入、试玩完成稿或替换目标。完成仅表示候选稿通过复核，仍须另行确认合入。工作稿变版或内容相同都不是合入回执。

合入前用第 0 份检查点复核底稿，在真实宿主消费本次作者确认。目标先登记合入意图，工作稿在保存新修订的同一次原子写入中记录本地凭据，最后才在目标中登记 `appliedRevision`。凭据绑定工作区和作品、目标、批准号、检查点、前后相邻修订以及可用的原来源印记。意图和凭据都不交给模型、客户端或导出稿，也不能充当下一次确认。

保存后若末次登记中断，重开查询当前目标时只核对原修订及其完整内容。AT 按保存时相同的兼容世界书、辅助字段和大纲规则对齐。全部相符才补记原修订；并发查询不重写工作稿、不调用模型。原件暂缺时仍能读检查点，原来源恢复后再核。未写入、换源、手动另存同文、另存里程碑或回滚，都不补签。已经登记的合入历史不会因日后继续编辑而丢失。

旧档若仍显示运行中，冷开只在同一目标目录的复核阶段核实完成：计划已批准，清单、总账、审计与实际检查点相符，Ralph 的下一轮恰为完成回执，只有当前检查点一项证据，无待办或未结轮，复核摘要与目标进度一致。目标总账此时可能仍在执行或刚登记完成。核实后只补一次业务完成记录，按原目标号并发查询也返回同一个新批准号；不重新问模型，不沿用运行时批准号。

发现未登记的下一份候选稿，或完成记录互相矛盾时，`goalStatus` 返回 `blocked` 与 `reason: GOAL_RECOVERY_REQUIRED`，不续发或覆盖。原检查点仍可读；有额外稿时，按返回的 `unverifiedCheckpoint` 显式查询 `goalCheckpoint`，结果标记 `unverified: true`，不计入已完成进度。可取消保留存证。正常用户暂停或预算用尽仍可确认续做，不能单凭 Ralph 留有未结轮就判为错稿。

自主目标遇到已发调用的用量回执丢失或调用结果未明，立即停在最后一个已登记检查点。状态为 `blocked`、`unknown: true`，`reason` 分别为 `AGENT_USAGE_RECORD_FAILED` 或 `REQUEST_OUTCOME_UNKNOWN`，`lastError` 保留原失败码。旧档有这两种未明记录也禁止续跑，重新批准不能代替核实。作者可查原号、检查点，或取消留证。只有 `MODEL_USAGE_STORAGE` 而没有调用已发证据，不判作已发回执丢失。

编辑或复核的模型请求若已在请求层停止，目标循环不得另起一步重播整轮工具。包括鉴权失败、已输出部分正文、明确不可重试，以及请求层已交回的限流或临时故障。保留原错误码和最近检查点，等作者处理后重新确认；结果或计量未明仍禁止续发。已收到完整回复后发现改稿缺页、字段不符等可修正错误，仍沿原有纠错步骤重读、修稿。该步骤不能借用前一次的读据。

作者在调用尚未结束时点停，编辑立即暂停；`pendingRequestId` 是该步的原请求号，对应模型调用的 `callContext.recoveryId`。此时不采用迟到正文，也不重发：原结果未收口时，续做在审批前返回 `GOAL_BUSY`。已确认的正常回执仍须记用量，明确未发或已正常收口后可按原暂停流程确认续做。回执丢失或结果未明时转入上述待核状态，保留原号。重开后仍无终态证据，不把未决当失败。取消保留原号记录；迟到回执只更新对应目标，不改变取消结果或新目标。

## 工坊里程碑、续做与写入期体检

工作副本保持 `original-card-working-copy@0.2` 格式；旧文件没有 `milestones` 时按空列表读取。里程碑在同一原子工作副本记录中保留最近 20 份完整 `card` 与可选 `preset` 快照，普通保存和撤销保留该列表。

- `save_workshop_milestone({ label, stage, resumeCursor?, expectedRevision, milestoneCheckpoint? })` 保存当前已写入草稿快照；`stage` 为 `core|worldbook|ui-regex|polish|custom`，`resumeCursor` 可记录 `completedBatches/totalBatches/nextNote`。保存推进草稿版本，`sourceRevision` 指向保存前版本。
- `list_workshop_milestones({})` 按保存顺序返回摘要数组，含 `milestoneId/label/stage/sourceRevision/createdAt/resumeCursor/wbCount`。只沿标有 `current:true` 的那一项自己的 `resumeCursor` 续做。例如先存 A、再存 B、回滚到 A，顺序仍是 A、B，当前是 A。手改、撤销或缺少依据时不猜选。没有当前项或该项没有游标，先核对当前稿和待办；内容相同不代表同一版，游标也不代表写入许可。
- `agents.listMilestones({ sessionId })` 返回 `{ revision, milestones, rollbackParts? }`。仅已有普通 ST 会话按当前稿可独立恢复的部分列出 `rollbackParts`，例如 `["worldbook", "greetings"]`。缺省只支持原来的整稿操作。列表不逐份读取历史内容，具体里程碑还须核对原件。读取期间另存导致版本不一致时返回 `WORKSHOP_COPY_STALE`，端口更换返回 `AGENT_DRAFT_UNAVAILABLE`；重新打开对应稿再读。
- `rollback_workshop_milestone({ milestoneId, expectedRevision })` 只建立待确认提案；必须经宿主 `issueApproval` 与 `agents.approve` 的真实作者单次令牌确认才恢复快照。回滚推进版本并把回滚前完整状态放入 `edit.before`，可用既有 `undoEdit` 反悔，历史里程碑不删除。回滚恢复整张卡，因此只在 `targetScope.mode='full'` 时供应有效申请，单区编辑须先切换完整范围。

手动恢复时，作者可以只取回旧世界书或开场，保留当前稿的其他内容和独立预设。调用 `agents.requestMilestoneRollback({ sessionId, milestoneId, expectedRevision, part? })`。省略 `part` 仍是整稿；显式指定只能是 `worldbook` 或 `greetings`，其他值报 `WORKSHOP_MILESTONE_INPUT`。助手工具不接受此参数。目标不支持、两稿中无法唯一确认要替换的容器或联动身份时，报 `WORKSHOP_MILESTONE_PART_UNAVAILABLE`，不得改为整稿。里程碑已被淘汰报 `WORKSHOP_MILESTONE_MISSING`，当前修订已变报 `WORKSHOP_COPY_STALE`。

局部申请只生成一次待审提案（`status: 'awaiting_confirmation'`、`requiresConfirmation: true`）。申请结果和两种 `pendingProposals` 视图都返回 `proposalId, milestoneId, revision, part`，其中 `revision` 是申请时的工作稿修订。整稿待审也返回原 `milestoneId`，但不带 `part`。确认前在原会话逐项核对；旧票查不到目标号时，只能取消后重提。用原 `agents.approve({ sessionId, proposalId })` 确认，不另传范围；取消用原 `agents.reject`。批准时在工作稿写锁内重新核对，世界书随历史快照取回整份条目身份映射，开场一起恢复首条、全部备选及其自定义标题。一次写入只推进一个修订，保存整份撤回前像，不把局部恢复标成整稿里程碑或续做游标。成功返回 `status: 'draft_applied'`、`rolledBack: true`、原 `part`、`milestone.milestoneId` 和新 `revision`。客户端只重读，不再拼回其他字段或二次保存。

开场标题按 `data.extensions.rph_greeting_titles` 原序取回，第 0 项是首条，空字符串保留该位置。旧稿没有标题时移除当前稿的标题字段，其他扩展不变。两版的开场数可以不同；每版的标题若存在，必须是与该版开场逐项对应的字符串数组。来源歧义、类型或数量不符时，不允许单独恢复开场。

若批准回执丢失，在同一作品重开后查 `agents.readEditState({ sessionId })`。仅当这笔局部恢复仍是当前可撤改动，`edit.rollback` 才给出 `{ proposalId, milestoneId, part, fromRevision }`。核原号和原范围、`edit.canUndo === true` 且 `revision === fromRevision + 1`。后写、已撤或证据不足时不能由缺项推断未写入，也不能自动补发。

`tiered` 仍是平衡档：没有批准蓝图时沿用原审批；已批准蓝图下，`propose_worldbook_batch` 可用 `planRevision` 与 `blueprintStep` 绑定当前蓝图 revision 及原文 checklist 项，常规非破坏性增补可继续，删除或结构变更仍确认。`milestoneCheckpoint: true` 标记阶段抽检停顿，后续写入等待作者确认；原 `ask_all` 与自动档审批含义不改变。

普通改卡时，若保存了“世界书批次完成，停下抽检”，随后助手报错或作者点停，重开后仍可查阅、试玩这一版。继续写之前，作者须确认抽检或明确取消这次停顿；关闭会话不算取消。直接保存里程碑和已批准蓝图的自动批次都将 `awaitingReview: true` 与快照一次保存。本机只认当前修订刚保存的那份里程碑，旧稿没有标记就不补设。手动另存或回滚后不会因内容相同而恢复旧停顿。引导新卡中断时仍按该轮的原审批处理。

`pendingProposals` 与 `readHarnessState` 在同一会话指向同一份抽检提案。另开会话要按现稿重新签发，不能复用原会话的提案或令牌。确认或拒绝时核对作品、里程碑和修订，只解除这次停顿，不改卡、不推进修订、不丢续做游标。两个会话同时操作，也只能解除一次。模型、蓝图和恢复记录均不能代作者做决定。

`/goal` 可以在这份稿上制作独立候选，但批准目标合入不能代替处理抽检。若同稿仍待抽检，保存工作稿时拒绝合入（`WORKSHOP_CHECKPOINT_PENDING`），原目标和候选仍可查看。作者处理抽检后，如稿件仍是原版，可重新确认合入，不必重新生成。手动改过稿则按原版本冲突处理。

工坊的 `exit_plan_mode` 提交蓝图后，同时在既有 `pendingProposals` 中提供 `tool='approve_workshop_blueprint'` 提案及完整蓝图；作者通过原 `issueApproval/agents.approve` 确认后，`plan-store` 才进入 `approved`。拒绝该提案回到 `planning`，继续修订。此审批只改变蓝图状态，不写卡，也不在模型运行中等待作者，以免阻塞审批入口。已有自动档 `auto_draft` 保留，工坊桥也接受 `auto_all`；蓝图和整卡回滚始终需要作者确认。

`validate_card_tech` 保留原返回字段，新增 `mvuCrossCheck`：初始化变量路径、显示读取、更新写入及四件套闭环诊断；对应 `issues` 带出处与错误路径。使用现有 JSON/YAML 初值解析，忽略元键，普通纯文字卡不产生 MVU 告警。

前端可直接消费 `mvuCrossCheck.entries`（初始化条目及解析结果）、`paths`（有效点路径）、`displayReferences`（`field/ruleId/ruleName/templateId/path`）、`updateReferences`（`field/entryId/dialect/path/pathText`，`path` 是路径分段数组）、`updateRules`（启用更新规则数）、`placeholders/placeholderConsumer` 及 `issues`。告警种类为 `mvu-display-path`、`mvu-update-path`、`mvu-init-no-update`、`mvu-placeholder-no-consumer`；原有 `mvu-initvar-json` 继续报告初值解析错误。更新条目标题中的 `[mvu_update]` 也参与闭环判断，动态目标不按静态路径报错。

`propose_worldbook_batch` 的 `append/upsert/patch` 回执新增非阻塞 `keyWarnings`，基于合并后的完整世界书统计本批涉及的主触发词：同词至少出现在 6 条不同条目中，或非正则单字符词时，返回 `key/hitCount/entryIds/suggestion`，建议改用具体组合词或移入次级关键词 `secondaryKeys`；保存与审批状态不因提醒改变。

`agents.run` 仍使用原会话、消息、选模和审批入口，新增以下可选参数：

```js
{
  sessionId, requestId, messages,
  attachments: [
    { path: novelAbsolutePath },
    { name: '设定.md', content: '# 设定\n正文', encoding: 'utf-8' },
    { name: '图片.png', content: 'iVBOR...', encoding: 'base64' },
    { attachmentId: 'sha256:...' }
  ],
  targetScope: { mode: 'section', section: 'worldbook' },
  references: [{ runtimeId: 'sillytavern', workId: 'reference-work',
    referenceId: 'optional-stable-id', title: '参考卡名', summary: '原有摘要' }]
}
```

省略 `targetScope` 等同 `{ mode: 'full' }`；`section` 必须是 `basic`、`character`、`opening`、`worldbook`、`variable`、`regex`、`ui` 或 `system`。选区只限制写入，读工具仍可读取整张工作卡和本轮公开关联的参考卡。参考卡只读工具通过宿主已有作品读取端口取得原文，不接受客户端传入原卡对象，也不写入该端口。

## 附件与溢出工具

Workshop 和 general Agent 自动获得以下工具；只有本会话摄入的附件 ID 可读，源路径只在宿主摄入时使用，模型不能按源路径读取其他文件。

- `list_attachments({ offset?, limit? })`：返回元信息分页。
- `doc_outline({ attachmentId, offset?, limit? })`：返回章节目录；章节号 `chapter` 从 1 开始，行号从 1 开始。
- `fs_read({ attachmentId, startLine?, endLine?, chapter? })`：按行区间或章节号读取；原文过大时返回 `spillId`。
- `fs_grep({ attachmentId?, query, regex?, flags?, context?, offset?, limit? })`：关键词或正则检索，返回行号和上下文，`offset` 从 0 开始。
- `read_spill({ spillId, offset?, limit? })`：按 UTF-8 字节分页续读，返回完整字符边界和 `nextOffset`；使用返回的游标继续读取。

Node 直接调用共享层时，摄入还接受 `Buffer` / `Uint8Array`、`{ buffer, name }`、`{ base64, name }`、`{ text, name }`。文本严格探测 UTF-8，再探测 GB18030，存储编码统一 UTF-8；`sha256` 和 `attachmentId` 对应实际存储字节，`sourceEncoding`、`sourceSize` 标明输入编码和大小。其他附件按原字节存储；二进制格式没有文字提取器时，读工具明确返回不支持文本读取，不把二进制当小说。Office/PDF 提取器可经共享层边界注入，不增加编译依赖。

<=4KB 文本可带短预览；大附件只注入元信息、章节数和工具提示，不注入全文。所有模型可见工具结果超过默认 10KB 阈值均存储到本会话 spill，模型获得短摘要、ID 和续读提示；`read_spill` 本身返回有界页面，不重复溢出同一页面。

## 参考卡工具

- `read_reference_card({ referenceId?, name?, section?, offset?, limit? })`：按 ID 或卡名读取一个区块；不提供身份时拒绝，未列入本轮 `references` 的作品拒绝。
- `search_reference_worldbook({ referenceId?, name?, query, offset?, limit? })`：按关键词搜索标题、触发词和正文，返回命中条目分页。

省略 `referenceId` 时使用 `${runtimeId}:${workId}`；原摘要继续供应，原卡正文仅通过工具按需取得。

本轮传入 `attachments` 时，`agents.run` 的返回值增加 `attachments` 元信息数组，客户端可保存其中的 `attachmentId` 并在同一会话后续轮次引用；未传该参数时返回值保持原形。

## 选区写入拒绝

`propose_card_fields`、`propose_card`、`create_card_draft`、`propose_worldbook_batch`、`propose_card_blocks` 及其细粒度提案入口共用选区检查。路径提案按已有卡片自省区块归属判定；整字段值只能修改对应区块，跨区容器不得整体覆盖。

选区外提案在生成提案或写入前抛出：

```js
{ code: 'WORKSHOP_SCOPE_RESTRICTED', recoverableTool: true,
  allowedFields: ['worldbook'], section: 'worldbook', message: '...' }
```

模型工具循环将该错误返回给模型，可在同轮改正；错误不会创建审批提案或修改草稿。省略选区保持既有行为，审批和明确保存仍由原工坊端口负责。

## 共享层 Node 接口

`createAttachmentStore({ root, extractText? })` 返回 `ingest(input)`、`get(attachmentId)`、`list()`、`readText(attachmentId)`、`outline(attachmentId)`。`root` 为单一作用域的绝对目录；读取仅返回本作用域资产。`readText` 供纯 Node 工具使用，不用于提示词注入。

`createSpillStore({ root, thresholdBytes? })` 返回 `guard(value, { toolName? }?)`、`saveText({ content, suggestedName?, owner?, source? })`、`read({ spillId, offset?, limit? })`。

`createFsTools({ attachments, spill })` 返回上述五个带 `description` / `parameters` 的函数工具。`createFsSandbox({ root })` 返回异步 `resolve(path, { allowMissing? }?)`，拒绝穿越和实际路径越界的符号链接。

本目录模块为纯 Node ESM，可供其他后端直接 import；作用域目录由宿主创建。便携包须包含本目录源码、`LICENSE` 与 `NOTICE.md`。

直接使用默认 transport 时，新增附件需要函数 handler 工具表；只有 JSON 工具声明数组的旧调用保持原 owner 循环，此类调用新增附件会明确返回 `AGENT_ATTACHMENT_TOOLS_REQUIRED`，由原 owner 接入摄入和检索工具后再使用。

## Phase B：持续制作、分工考据与隔离试玩

Workshop 与 general Agent 的函数工具循环自动供应目标、总账和只读子代理工具；不改变原模型选择、草稿审批和保存入口。

- `createGoalStore({ root })` 返回 `get()`、`create({ title, criteria, progress?, notes? })`、`update({ status?, title?, criteria?, progress?, notes? })` 与 `tools`（`get_goal`、`create_goal`、`update_goal`）。每个作用域一个目标，写入 `goal.json`；状态为 `active|paused|completed|blocked`，创建默认 active，已有未完成目标不得隐式覆盖。
- `runGoalRounds({ store, runRound, maxRounds, signal? })` 仅在 active 时继续，每轮重新读取目标；完成、暂停、阻塞或达到调用方明确给定轮数即返回实际轮数和目标，不绕过作者确认。
- `createTodoStore({ root })` 返回 `read()`、`write({ items })` 与 `tools`（`todo_read`、`todo_write`）。`todo.json` 整表原子替换，每项包含唯一 `id`、`title`、`status`、`notes`；状态为 `pending|in_progress|completed|blocked`。
- `createSubagentRunner({ root, runAgent, tools, maxConcurrency=6, maxRetries=1 })` 返回 `spawn`、`spawnBatch`、`list`、`readResult`、`cancel`、`close` 与标准 `tools`。`runAgent({ subagentId, role, task, attachmentIds, focus, modelSelection, messages, tools, signal })` 在干净历史中使用父级已授权模型及只读材料工具；仅供应 `list_attachments/doc_outline/fs_read/fs_grep/read_spill/read_reference_card/search_reference_worldbook`，指定 attachmentIds 时进一步收窄附件范围。单个 spawn 返回已排队身份；batch 等待各项结束并返回逐项状态，单路失败不终止其他项。取消传播 AbortSignal；原错误和尝试次数写入 `subagents/`，unknown 或取消不重发。宿主关闭时排空子代理。只读进程内并发是否加速由同输入测量确定，不预设倍数。
- `createSessionCompactor({ root?, contextWindow=32768, thresholdRatio=0.7, keepRecentRounds=4, toolResultChars=1500, summarize? })` 返回 `compact({ messages, goal, todo, force? })`。旧轮大工具回执折叠为工具名、调用 ID、摘要及原文索引，当轮回执完整保留；达到估算窗口高水位或显式 force 时压缩早期历史，保留当前目标、完整任务总账、蓝图/已确认约定及最近四轮原文。蓝图与已确认约束按原文字节完整保留，不做长度截断；早期各轮普通原话摘录才允许截断并标注。全部 system 消息（含工坊制卡契约）保持 system 角色、原文和彼此顺序，不被并入 user 摘要，也不改写其指令权限；压缩后摘要仍是 user 角色。中文按每个非 ASCII 字符一个 token、ASCII 四字符一个 token 保守估算，避免长中文历史漏触发。未注入摘要端口时，结构摘要带早期各轮原话摘录、原消息索引与截断标记；注入模型摘要时仍无条件附加当前目标与完整总账的 canonical 状态块，模型文本不能替代。后续普通请求刷新摘要时只更新其中的目标与完整总账，保留已确认约束行、省略区间与原文索引；不会用轻量提示覆盖 canonical 块。原历史和摘要存入作用域，工具循环每次请求前应用，当前原文不被改写。

工坊的批量调研（`spawn_subagents_batch`，包括经 `tool_invoke` 调用）要等已接纳的全部子任务结束，含正在登记身份或保存结果的任务。停止或超时先阻断父轮续问，收齐前本会话仍忙。逐项已知失败仍可交给主笔；已执行却丢失用量或结果未明时，父轮转为 `unknown`，不再续问或换号重发。按父请求号和子任务号核对本机记录。计量未明优先于其它未明、取消和部分派单失败；取消已终结项返回实际终态。单独后台委派仍按原接口取回结果。

手动工坊和通用助手用 `spawn_subagent` 单独派单时，收到 `queued` 即可继续。接单时将本次通知和工具一起绑定；后续轮次换了主笔请求号，也不会改掉这项考据的归属。若该项后来结果或用量未明，按派单时的父号查 `readRun`，返回 `phase: 'unknown'` 和该轮的 `unresolvedSubagentIds`。已完成的另一轮仍可用自己的原号查看；其他号不提供这几个子号。同一会话停发新问与退避重试，已发出的用量照常结清。已明确失败、已完成或仍在排队的考据不触发此停发。运行器只通知宿主本人签发的子号，不把通知送进提示或交给模型调用。

ST 工坊的 `build_from_novel` 和 `build_from_outline` 用主笔请求号查 `callContext.recoveryId`，再按 `callContext.requestId` 区分片段。例如主笔请求 `first` 的首片为 `first:chunk-1`，重试沿用该片号，`httpRetryCount` 从 0 递增，每次实际发送有独立的 `callId`。第二片用 `first:chunk-2`，重试序号重新从 0 开始。

每片首发和每次退避后重试前都复核当前作品授权与该片取消信号；撤权或点停后不再发。点停或超时后等待在途片段和计量结清，期间不接新任务，不交迟到草稿。已记的用量不再补记。即使先有片段明确失败，另一片结果未明或已执行却丢失计量，主笔原轮仍为 `unknown`，停止同批后续操作，原号和换号都不得重发。只有明确拒绝（如 401）且没有未决片段时，按普通提取失败处理。

目标、总账、子代理清单、世界书体检和试玩结构化回执免于 spill 分页；旧回合仍可按上述规则修剪。普通 import 的共享模块为纯 Node ESM，附相邻 MIT LICENSE 与来源说明。

普通压缩中，原有判据选中的蓝图和明确约束逐条保留原文，含首尾空白和末句。它们不分摊历史选摘的额度；超过实际模型窗口仍由原容量检查处理。刷新总账或再次压缩时，取起止标签各占一行的最后一个完整状态块。正文和摘录中引用的标签不改变约束或原文索引。

手动分步创作和接续已有作品的改卡对话时，作者可在一句话末尾撤回前面的要求。首问与工具续问压缩时，宿主用本轮作者消息本身划定边界：分步创作取带稿件修订的任务行，接续改卡取本次随对话修订提交的唯一作者行。完整保留这行及之后的本轮材料。工作稿、附件、参考、工具目录和重复调用提醒即使用 `user` 角色，也不能把这次改意挤进历史摘要。旧问、摘要或参考中同样的文字不能取得当问身份。绑定只在当次请求内有效，不写入消息或存档；没有绑定的普通对话仍按原轮次处理。

接续已有作品的手动改卡对话时，压缩摘要把历次请求标成历史参考。比如作者退回“免押金”的提案，下一问改为收押金，首问和读卡续问都不能再把旧要求称作已确认的约束。原来选中的长要求仍整条保留，不受分步项目的选摘额度限制。按作者后续改意理解旧话；保存结果查工作稿，写入仍需本次有效授权。

分步项目的旧对话只作历史参考。压缩时优先从最近的作者原话起选能完整容纳的连续几条，按原顺序、原消息索引交付，同文不同次不合并。选摘预算为窗口的 15%（向下取整，至少 600 个估算 token），不单独按 600 字切句。放不下的长话仍可由摘录标记和索引回查，再次压缩沿旧摘要的来源找回原版。作者是否确认简报、批准哪份工作稿，分别以项目记录和本次审批为准。

`read_compacted_history({ historyRef, messageIndex? })` 从本会话压缩原文索引读取完整历史或指定 0 起始消息；超大原文通过原 `read_spill` 续读。压缩只改变模型可见投影，不删除核对旧细节的来源。

宿主每轮调用子代理运行器的 `bind({ runAgent, tools, guardResult? })` 刷新已授权材料；已接纳任务保留接纳时快照，不随之后的 bind 改变。`guardResult(value, { toolName })` 接已有 `spill.guard`，在只读子代理边界完成溢出并登记可续读 ID；附件子集不能读取其他子代理或父会话的任意 spill。`createAgentHarness` 已自动绑定此边界。

工坊派出的考据只读本问绑定时已接纳的附件版本。省略 `attachmentIds` 表示这批全部附件，显式列表只能在其中再选，`[]` 表示不选。清单、目录、逐页读取和检索共用这个范围；即使知道后来上传的附件号，也不能从旧任务读取。下问的同名新稿、部分摄入后失败的批次都不倒流到旧任务。新问仍按当时的会话授权取材，原任务已获准的续页照常可读。

## Phase B+：工具循环与长上下文

### AT 主笔的工具与回执

主笔沿用官方 DSH 串行调度。同批调用号唯一；执行时按本批声明和 `execution.callId` 核名，按 `tools/result` 的终态交付。前置拒绝即使跳过工具本体与 `post-execute`，也只占自己的位置：同批后续查阅和模型能读到失败，不能据此取得原文。未启动的取消项没有业务回执。调用身份、执行与终态无法对上时停止，不续发、不结算。

调用号是供应商的批内别名。跨批重用时，之前的原件、回送的 `reasoning_content` 和工具结果各归原批；不按最新同号回填。原有请求中已带入的历史消息保留原貌，不当成本轮工具执行。续读进度按原件身份计算，换调用号重复读同一页不算进展。

### 工坊手动创作、分步自动制作与自主目标的工具循环

受信装配的两个 JSON transport 入口都给 `createDefaultAgentToolTransport` 注入 `workshopLoop`。工坊作者请求由宿主标记为手动（`workshopRead.manual`），且本轮有向模型声明的可执行工具时，由锁定的官方 DeepSeek Harness `0.2.3-alpha.3`（`841f76d3`，MIT）驱动模型步和串行工具批次。已有卡编辑、分步新作和作者批准后发起的下一块都按此判断；AT 局改工具只决定可用操作和纠错提示。分步目录里的扩展仍须先用 `tool_search` 查询，再用当轮、同阶段、同修订的 `schemaRev` 经 `tool_invoke` 执行。误直调扩展时整批不执行，按原调用号回送拒绝原因。

同一次手动创作中，模型可以先后用同一个调用号查第 1 条和第 2 条。前一次必须是宿主通过 `acceptWorkshopRead` 确认并已回送的直连只读取材，下一批须用同一工具、该号从未用过的参数。按执行前的 JSON 参数核对，忽略各层对象的键顺序，保留数组顺序。查过 A、B 后不能再用该号查 A。同批重号、换工具、未确认或失败的调用、扩展、预检、试玩和写入均不能借此复用。普通与官方循环都保留原调用号，只按本批实际送达的回执判断进展；历史同号、折叠指针和换参数本身不能证明读到了新材料。请求幂等、授权、用量和显式批次上限不变。

例如 ST 世界书第 1 条太长，只交回续读地址。首次拿到地址可以继续；把同一条的 `limit` 从 1 换到 2、3，只换来新游标时，先提醒，再按无进展停下。按宿主实际取到的修订、原书路径和原行号区分地址，不靠页长、字节数或游标编号。只有地址时不记为读过正文；原行不可核实时也不猜原条。随后实际读到的原文和新页仍按实收核对。

手动创作的 `read_spill` 按同一 `spillId` 实收正文的 UTF-8 字节区间累计，直读和工具发现入口共用。已收 [0, 768) 后，改读 [0, 512)、[0, 256) 只会先提醒、再停止；补上空洞或交来部分重叠的新字节可以继续。换地址重交相同起点、续读游标和正文的整页不算新材料，但只在新地址记下该页，不能把旧地址的其他已读范围带过去。

同一问内重读已有 ST 世界书原行、原卡字段（`read_card_field`）或原卡块（`read_card_blocks`）时，若宿主同时核到了工作稿来源和正式底本，来源或正式版本变化后，按新版本分别核对原件、地址和实收页。即使正文相同，也能读完新版本；换回已读版本则沿用这次提问中该版本的记录。仅有目录、空页或缺少来源证据时不分版。

整卡（`read_card`）与结构（`read_card_structure`）也按实际返回的原字段或原行核对版本。例如世界书缩成目录、简介仍完整返回时，可按新版读取简介；只有目录或空表时，换版不算新读。拿到新版续读地址不等于读过地址背后的内容。

不同原字段的中间页恰好相同，仍按各自的原路径续读。同一字段只换地址不算新材料。按块查阅时，只对本页实际交付的原行或可编辑字段逐项判断。两条备选开场即使同文也有各自的原位；已读过两条后改成合页，不会多算一次进展。版本依据不交给模型，也不代替审批：取得地址不等于读过正文，溢出内容须按同一地址从头连续读到末尾才算读过。

已知窗口时，先按可交付的完整一批判断有没有新材料。需要提醒时，提醒也计入同一请求，给实际交付的下一字节留出续读动作的空间；装不下就缩页，连最小回执和续读动作也放不下时在发问前停止。只按最终送出的页记一次进展。无需提醒的批次不预扣这段空间。

AT 的 `read_at_state` 按实际送达的草稿修订和底本分别记账。查到变量名不等于读过声明、显示位置或所选开场的值，引用条数也不能代替原条与变量的对应关系。只拿到无法定位的续读地址时，首次允许继续；换地址、调换键序、重复点名或改查已读子集都不算新材料。实际补到的字段、新开场、新页或换稿后的同名声明仍可继续读。

即使草稿修订和底本号都没变，原件也可能已更新。回执首次交来 `sourceChanged: true` 时，单独记下这条冲突提示，不重算已读字段，也不授予写入权限。只有续读地址时不推断原件状态。

大稿的自主目标和问卷等结构化请求使用 `authorPacket` 的只读分区工具，也交同一个官方循环驱动。一次调用只注册本稿的 `read_author_section`，不得借用手动会话或通用工具。查阅前言留在往返记录中，供下一步理解问题；阶段结果只解析最后一次没有工具调用的回答，不能把“先查原文”拼到 JSON 前面。用量仍按所有模型步记。

小稿能直接读完时不声明工具。无论是否分区，交回结构化结果的末帧若仍带工具调用，或以 `tool_calls` 结束，即使伴文是完整 JSON 也不执行调用、不采纳伴文，报 `AGENT_RESPONSE_INVALID`。编辑或验收停在原检查点，不自动重问；已发生的请求照常计量。正常结束时，空工具数组与未附工具调用等效。

同批查询多页时，某一项的分区、不适用的查询或偏移有误，按该项调用号反馈 `GOAL_SECTION_INVALID`。其余有效页照常送回，不为此重开编辑步骤。只认真正送达的原文范围；错页不能抵扣缺页。参数不是有效 JSON 时仍按整批未执行处理，换稿和权限失效仍停止。

立项和问卷只能查本次提供的快照。目标获准后，编辑与复核的每次模型请求（包括分区回送）都要核对立项原稿。若查阅时作者改稿，不再送下一包，保留检查点并停止这个目标。

稿件没变也可能撤权。宿主在发出每笔请求前和交回阶段结果前都核对本工作区的 `agents` 权限，包括分区续读、退避重试和无工具收尾。自行执行工具的外接端由宿主在交出请求前、接回答案后复核。核权和核稿回调都只留在本机。失权报 `HOST_02_ACCESS`，在运行的目标保留原检查点并暂停在 `blocked`，不把撤权计作编辑错误或自动重做。恢复权限后仍需作者确认续做。已发请求按原号计量；结果或用量未明时先核原号，不能续发。

例如，助手要给旧条目补一句花期。搜索返回第 104 条，只说明在哪里；应按下标读到这一条的末页再改，不能拿目录摘要覆盖整条。分区首包里已直送的内容可直接修改，在数组末尾加新项也不要求通读旧项。覆盖整段或它的父容器时，未改的分区无需重读，被替换的原文必须已经送齐。

ST 的 `character_book` 整本成区，且 `entries` 为数组时，`items` 给出条数、`itemPath` 给出原数组的绝对路径。整区页和单条页按这本书的同一份 JSON 原文合并已读范围，不重排条目、不以 UID 认领。仅追加目录数组的全新一行可以免读；往旧条目的关键词数组添词也属于改原条。没有数组的书不虚构条目下标。

`authorPacket` 每步只为本次不可变稿件生成一个 `sections`。工具返回对象、参数和调用号对应，且下一次实际发送的 `tool` 消息完整保留结果，才按 JSON 原文偏移累计已读范围。检索只登记扫描进度。缺原文报 `GOAL_SECTION_UNREAD`，指出本步缺失的分区、条目或偏移，不写候选稿；重试为新步，需重新取证。仅调用工具的外接端不能代签。读据不跨编辑、计划、复核、草稿或目标，不传给模型。

宿主与官方循环共用一次批次准入。已知窗口内，整批新读均送达并推进时不占默认四轮空转额度。重叠滚动只累计实际收到的原文，不能靠每次多读一个字反复抵扣。启动配置和单次请求另设的限制仍按实际批次，取较低者；窗口未知时保留四轮上限。回送前按最终消息与工具声明给后续调用留出空间；余额不足时停止，不把缺页记成完成。读据只保护修改依据，不确认作者接受了改动。

分步自动制作由 RPH 持有作者的一次授权和各块之间的进度。**每一块内部**复用同一个官方串行循环，仍只供应这一步准用的工具，不借手动会话的权限。宿主在本次保存并回读到紧邻修订后，等该批最后一项处理完成，经官方 `execution.concludeTurn()` 收束，不再花一次模型调用让助手复述“已保存”。各模型步按原调用号计量，不重记汇总。下一块仍须由宿主核实项目、版本与进度后发起。

只有当前授权、当前请求和当前底本的本地回读能结束本块。工具返回的同名字段、助手自述和旧稿都不作数。参数整批拒绝时不写；同批已有一笔落稿而另一项失败时，保留已存稿并交原错误，不续问或重写。点停或用量未明时先核原请求和已存版本。没有注入官方循环的原宿主使用同一判断，自行执行工具的外接端仍自行调度。

工坊把考据交给只读子任务后，宿主仍持有任务号、附件范围、取消、排空和结果存取。宿主为每项调研单独绑定 `workshopResearch`；有可执行工具时，该项的模型与工具往返也使用独立的官方循环。它只拿到已筛选的材料读取工具，不能调用父轮的写入、审批或派单工具。单项后台调研不因派单轮已返回而失效。

例如，调研查到一页附件后作者撤权，下一步就不应把这页发给模型。每次请求前都重核原工作区权限与该子任务的取消信号，包括退避后再试和达到工具上限后的无工具收尾。权限与记账回调只在宿主内执行。每笔已执行的回执按其调用号记录，供应端已记的不再补记；取消、撤权不抹掉前笔，汇总用量不再收费。未注入官方循环的宿主执行同一套校验和计量。

工坊和通用助手的考据达到工具上限时，只再问一次结论，不执行超限批次。先结清这一次的用量，再单独核对末答。末答没有正文、只有空白或仍要求调用工具时，先前的“我去查一下”不能代替结论。该项记为 `AGENT_RESPONSE_INVALID`、结果未明，不交给主笔；批量派单保留父、子原号，不自动重发。临发撤权、供应端明确拒绝或记账失败仍按各自原错误处理。末答有效才与前文合并，交回前仍需通过原授权检查。

读取参考卡或检索其世界书成功后，按宿主当次选中的作品身份为该子任务记下来源。每次临发与交回结论时都复核这些来源，含折叠为溢出页的结果。失去授权时该项失败，不交出迟到的正文。未读的卡、被拒的分页和其他子任务读取的卡不成为本项的授权条件。

在同一工坊会话中，主笔后来用 `read_subagent_result` 取回已完成的考据，仍须有权读取该项实际用过的参考作品。只从本轮列表移除参考卡不等于撤权。撤权后仍能列出任务状态，但不能把结论送给模型或作者，也不能从旧溢出页、压缩历史中的原行绕过检查。宿主按原任务号核对，不要求模型重报来源，不把授权写入工具回执。

分步创作时，移出最后一张参考卡且没有附件后，不能再委派新考据。若当前会话已成功登记过单项或批量任务，仍可在本轮工具目录查询进度、取消任务或取回结果。须重新查本轮工具参数；旧票据不能沿用。空会话、登记失败或其他会话的任务不开放这三个入口。已有未决或已撤权时，继续按原规则停发或拒绝交付。

工坊主笔每次向模型发送请求前都要复核当前作品的宿主授权，包括首问、退避重试和工具后的续问。末答返回后先结清已发调用与工具，再核当前作品权，才可把答文交给作者或记入改卡对话。撤权不撤销已经保存的稿件，不覆盖原失败或未决结果。默认桌面按连接身份授权；动态授权宿主可以在同一连接中拒绝某一作品。

末答验权期间，作者按原请求号点停且收到 `stopping`，验权通过后仍按 `cancelled` 收口，不交回迟到正文，也不把它存为改卡答复。只关闭会话仍按原约排空。已进入保存的操作以实际结果为准，已发调用照原号计量，结果或计量未明时优先保留未决状态。

工坊主笔直接取材或经 `tool_invoke` 取材也按本轮实际收到的参考页复核。空页、无效参数和只列在目录里的作品不占用读权；一旦取得正文，后续模型请求、工具操作和交回本轮答文前都要核对原作品。若中途撤权，停止沿用这些材料，已执行调用照原号计量。

手动创作与考据采用相同的逐笔回执约定。实际已发一问，后来因撤权未发第二问，第一笔仍按原调用号入账。兼容供应端只补未登记的调用，合计回执不再重复计费；入账未明不换号重发。

手动创作、通用助手及其只读考据在普通工具轮收到已计量的答复时，如果没有工具调用，`text` 也不是字符串，按结果未明处理。保留原请求号核对，同号和换号都不能再发；批量考据同时保留子任务号，主笔不续问。工具调用附带的空字符串仍合法。此处不改变自动制作、外接工具循环或达到上限后的结论检查。

同一会话中，参考页折叠后仍跟随当时的来源。即使下一轮已移除参考清单，只要请求续读原 `spillId`，仍须先通过当时那份作品的授权，再将读到的内容计入这一轮。新轮没读该页就不受牵连。作用域是宿主持有的本会话，不从助手刚才的话或请求里另填的作品编号认领来源。

压缩历史也按原工具回执核权。`read_compacted_history` 指定 `messageIndex` 时只核该行；不指定则核整份原文涉及的参考作品。脚本取材按该次脚本实际取得的材料识别。再次压缩、回查整档生成新溢出页或从旧页续读，都沿用相应来源。绑定只在当前工坊会话内，依据实际返回值和压缩前的原行位置，不从工具名、调用号、脚本输出或正文推断。旧对话由作者提供的文本不作工具收据。

阶段之间的计划、暂停、预算、接续与采纳仍归 RPH 的目标和检查点。AT 主笔、ST 与工坊共用 `agent-tavern-runtime/dsh-runtime/adapter.mjs` 的最小运行时装配，不共享会话和工具注册表。撤回入口只需从受信装配移除 `workshopLoop` 注入，仅对之后的新请求生效；运行失败、取消或回执未明时不换路重投。

通用助手在 `agents.run` 发起的主问和只读子任务，有本地处理器时也复用这个官方串行循环。由宿主在 `general` 场景按本次 `assistant/conversation` 或 `subagent/research` 绑定 `harness.generalLoop`；它只提供本次请求前的 `checkAccess()` 和可选的逐笔 `recordReceipt(receipt)`，不下发给模型。每次续问、退避后再试和无工具收尾都核权限与取消。原有批次上限和通用工具范围不变，不带入工坊编辑、审批或自动制作权限。仅有 JSON 工具声明的外部循环仍由原调用方持有。

例如，子任务读完附件后第二问结果未明，父问到此停止。保留父请求号和未决子任务号，查原记录，不改号再问；已知拒绝仍可作为该项失败交回父问。取消时也要等在途批次的实际结果，已经执行的调用分别按原号记账。只补供应端尚未登记的回执，不重记汇总；写账失败保持 `AGENT_USAGE_RECORD_FAILED` 和未决状态。没有装配官方循环的宿主也遵守同一套授权和记账约定。

每个作者请求使用一次性内存会话，不加载 DSH 文件、Shell、凭据、扩展或独立的存档插件。模型选择、真实请求及费用、上下文压缩与续读、权限与修订复核、提案和批准始终沿原宿主。只注册本轮实际明列的工具；按 `execution.callId` 与本批声明对应，不能用同名工具猜测。整批先核身份、声明与 JSON；任一不可执行时报原错误或逐项拒绝，整批不运行处理器。最终结果事件也核对原号与顺序，不靠可能跳过的 `post-execute`。报错或点停后不触发新步骤；重开按原请求号、持久待审副本或已存稿核对。

工坊宿主工具在 DSH 内统一使用 `rph_` 前缀，模型端名称、声明、参数和回执均不变。官方保留的 `run_code` 不可注册或覆盖；工坊同名入口仍只连到宿主本轮的只读脚本工具，未装配时不可调用，不能用内部名称绕过本轮授权。完整回执仅归实际发包侧保存、折叠和续读；临时调度日志只需记录对应执行的交付状态。

执行接口直接使用官方 `packages/core/agent-loop` 和 `tools`；参考 dsh-tavern `5184a3a` 的 `tavern-plugin/lib/host/tools.js` 与 ElecKoi `34f8434` 的 `packages/client/features/dsh-client-roleplay/src/host/tool-policy.mjs`（均 AGPL-3.0）分离工具可见性与执行准入。沿用本仓按作品、工作稿和编辑段发给的处理器，避免重复发放外部能力；不复制两者的宿主代码。

### 升级官方运行时前，先验中断与双端供件

重开后先查原号。假设同批有两次工具调用，只有首项记过 `tool/call`，两项都没有结果。官方持久会话只读时仍是未完的原记录；持写权恢复时，首项应为 `TOOL_OUTCOME_UNKNOWN`，次项为 `TOOL_NOT_STARTED`，原回合为 `interrupted`。再恢复不重复补项，也不自动发模型或重办工具。这组中断情形是升级前的验证要求：应在隔离目录使用带 JSONL 持久后端的官方依赖核实，不给 AT 或工坊增加持久会话。工坊到底有没有写入，要看同一请求的宿主回执、工作修订和待审组；工具未决不能当作未写。

目前保留两份 `0.2.3-alpha.3` 精确锁。[官方 `0.4.0-rc.1` 源码](https://github.com/deepseek-ai/deepseek-harness/tree/a27af8b2726eccfcbdbffc1c79b5100248bb81bc/packages/core) 的 `session/src/index.ts` 只导出 `SessionStore` 类型，实际插件在 `session-store`。`agent-loop` 还需 `sessionData` 服务；`session-data` 提供抽象接口，官方实现 `session-data-persisted` 按是否挂载持久后端决定是否写盘。只换默认导入，或只接注册表的 `ctx.agents.create`，均不足以升级。`resume` 需要原号和持久后端，不能用创建新会话代验。

升级时分别沿 `dsh-release-dependency-supply.mjs` 核 Windows x64 和 Android ARM64 的实际编译产物。两端都要找到 JSONL 的 `worker.cjs`；Android 的主入口和 worker 都不得再加载 Win32 绑定。核实际包的导出、依赖、许可、重开和旧格式迁移，再验两端宿主，不能用 TypeScript 源码或桌面运行代签。恢复口径参照 dsh-tavern `5184a3a` 的 `tests/failed-turn-session-restore.test.mjs` 与 ElecKoi `34f8434` 的 `docs/adr/0020-roleplay-history-recovery.md`（均 AGPL-3.0）；此处直接用官方 MIT 插件，保持 RPH 的写入与计量权。

### 共用的函数工具能力

下列辅助模块为纯 Node ESM。既有模型回执、工具 JSON 回执和作者审批含义保持不变。

- `createRepeatToolGuard({ thresholds=[3,5,8], exclude=['read_spill','todo_read','get_goal','list_attachments'] })` 返回 `observe(toolName, args)` 与 `reset()`。工具名与深键排序后的完整 JSON 参数形成签名；达到首阈值时温和提醒，后续阈值要求换思路。不同调用或新用户轮次重置计数；排除工具不计数。提醒作为额外文本消息在工具批次全部回执结束后反馈，不改写工具结果，不中断调用。
- `withToolTimeout(fn, { timeoutMs=120000, signal, toolName })` 调用 `fn(derivedSignal)`，截止期同时中止派生信号并结束等待。超时抛出 `code='TOOL_TIMEOUT'`、`recoverableTool=true`、`toolName`、`timeoutMs`、`message`；外部取消保留原原因。transport 把派生信号作为 handler 第二参数 `{ signal }` 传递，工具的 `timeoutMs` 优先于 transport 默认 `toolTimeoutMs`；试运行或子代理批次可声明更长预算。工具须遵守信号停止实际工作；超时不重发工具。
- 工坊读操作超时可以给出一次失败回执。写稿、送审、里程碑、需落盘的作者确认和发起试玩一旦超时，立即停止本轮，不执行同批余项或再问模型。已进入的写入仍由原队列等到落盘和回读才释放忙态。已确定的结果查本轮、待审项和已存稿；未决保持 `unknown`，不可换号重投。只取上次试玩报告仍是读操作。
- `runWithLlmRetry(fn, { maxRetries=3, baseDelayMs=800, maxDelayMs=15000, signal, isRetryable, sleep })` 只在单次模型请求失败时退避重试。HTTP 429/5xx 的终止条件见下方上游增量；网络 ECONNRESET/ETIMEDOUT，以及 MODEL_EMPTY_RESPONSE/MODEL_OUTPUT_INCOMPLETE/server_error/rate_limit 可重试；400/401/403、AbortError 和确定性请求错误不可重试。指数退避加抖动，尊重 Retry-After 与取消；耗尽后保留原错误。transport 构造参数与调用参数均可提供 `llmRetry` 覆盖策略；不重试工具、用量保存或完整一轮，既有无 handler 调用仍保留其输入和返回形状。
- `spawn({ role, task, fork?, ... })` 与 `spawnBatch({ tasks, fork? })` 支持只读分叉，批次项可覆盖批次默认值。`bind({ runAgent, tools, parentMessages?, guardResult? })` 接收本轮已完成父历史；`fork=true` 时以克隆的干净父文本前缀加本次只读任务开局，默认仍从空历史开始。父历史不含工具指令、工具回执、图片或未闭合轮次，当前未完成工具调用及后续内容不进入快照；子代理不能修改父历史。宿主和默认 transport 每次模型轮次刷新快照，排队任务保留接纳时绑定。
- `offloadOldestImages(messages, { keepRecentImages=2 })` 不可变地把早期 OpenAI `image_url`、Responses `input_image`、通用 `image` 块换成短文本 `[已卸载早期图片以释放上下文]`，保留最近图片。compactor 对图片使用保守 token 预算，在窗口高水位或 force 时先卸载旧图；原图片仍随原历史持久化供核对，普通低水位会话不卸载。
- `searchText(items, query, keys)` 按 `keys(item) => { fuzzy: [标题或短名称], substring: [正文] }` 返回匹配项稳定排序；每个查询词必须命中，依次优先前缀、子串、词首开始的模糊子序列、正文子串。同分保持原顺序；空查询返回全部。`scoreTextMatch(query, keys)` 返回分数或 `null`，`normalizeSearchText(text)` 和 `localizedValues(text)` 供调用方复用。支持无空格中日韩文字及 Unicode 规范化，不增加索引服务或修改现有卡库搜索入口。

图片估算采用每块 4096 token 的保守预算，不解析图片分辨率；宿主仍须服从实际模型窗口。`Retry-After` 通过错误的 `headers`、`response.headers`、`retryAfter` 或毫秒字段取得。桌面 provider 只转交等待值，不把完整响应头写进日志。

`isRetryable` 可进一步收窄瞬态错误集合，不能扩大到未明确分类或确定性错误；`maxRetries=0` 可关闭重试。示例：`createDefaultAgentToolTransport({ singleRun, readProtocol, llmRetry: { maxRetries: 1 } })`，本次调用再传 `llmRetry: { maxRetries: 0 }` 即仅执行一次。

### P0-2 · 单次请求的责任边界（2026-12-12）

实际执行模型请求的那层持有 HTTP 退避。桌面默认 transport 已处理时，交给 provider 的参数里不再附带 `llmRetry`；独立使用 provider 时可显式传策略。`runWithLlmRetry(fn, options)` 调用 `fn(httpRetryCount)`，首发为 0。已有部分输出、结果未知、保存用量失败或明确不可重试时原错返回。若点停与结果未明或已调用但保存用量失败同时发生，保留未决原错，即使它与取消原因不是同一对象；工坊按原请求号查账，不得当成一次普通取消重发。工具回填、草稿写入、审批和整楼都不在重试函数内。

宿主需要在退避后复核原授权时，传 `llmRetry.beforeRetry(httpRetryCount)`。普通和流式请求均在等待结束、开始下一次尝试前调用，从 1 计。该函数只做复核；拒绝时保留复核错误，不把它当作传输失败再试。复核期间取消也不能再发。是否重试、等待多久仍沿用原策略；不参与首发和已禁止重试的请求。

### 上游增量（2026-12-12）

- 实际失败响应的 HTTP 状态优先于正文中引用的数字。网关的 5xx、无失败状态但明确的 `upstream_sse_stream_failed`、DSH 的 `TRANSPORT`、`TIMEOUT`、`SERVER`、`RATE_LIMIT` 可进入同一退避；鉴权、额度耗尽、无效请求和输出已开始不得借外层错误码重放。`retry-after-ms` 优先于 `Retry-After`。只取等待值，不记录整份响应头。
- Agent 工具请求在任何工具可执行前，先确认模型完整收尾且各项参数是 JSON 对象。AT/LW 完整调用的 JSON 损坏或根部不是对象，整批报 `INVALID_TOOL_ARGUMENTS`；只在未交付文本且未执行工具时按原请求额度重试。正文与工具同帧时仍须整批拒绝，不能重发。断流、身份错误、业务字段不合格和结算 JSON 纠偏不是这类错误。保留裸协议客户端对原始参数串的读取权；工坊既有工具回执自纠仍适用于已有文本或自定义 transport，不允许重复提交同批有效写操作。
- 子代理原错误留给本地调用方和冷读；提供给父模型的工具结果只送错误码、HTTP 状态、是否未知、取消或失败的短说明，不回放上游响应正文。`run_code`、普通工具和 DSH 工具把取消传入正在运行的 handler。只能协作中止，不以超时推定写入已撤销。
- 通过 `ctx.agents.create({ sessionId, agentOptions, signal? })` 取得句柄；运行中的取消由持有者转送，结束时释放句柄和宿主作用域。公共 Hook 不公开 `agent-loop` 工厂或底层 Session 类。当前固定版本继续装配其原有 `dsh-session`；升级目标和存储迁移条件见上文「升级官方运行时前，先验中断与双端供件」。

AT 结算与 LW 各岗位自管一次空回恢复：传 `llmRetry.retryEmptyResponse=false`，底层对 `MODEL_EMPTY_RESPONSE`、`UPSTREAM_EMPTY_COMPLETION` 不补发，其他瞬态故障仍按策略处理。引擎调用 `waitForEmptyResponseRetry({ error, signal, sleep? })`，错开 1500–2500 ms，服务端要求更长时取更长值。未输出时才可重发同一个请求。多路由结算在发出请求前用 `onModelSelection(route)` 回传本次选择，空回只补在发生空回的路由上，不重新遍历已试过的通道。工具续轮、定向对齐不重置岗位恢复额度。并行岗位发生错误时，等同批请求终止后再将原错交回可关闭通道的宿主。

流式请求由 `streamWithLlmRetry` 使用相同策略，仅允许在正文或工具输出前恢复。AT 主笔的工具轮仍保留原有的正文选择：工具前已有实质正文、终轮空停时可取回原文，否则仅作一次禁用工具的正文补写。该步骤由主笔适配器持有，沿用原工具结果，底层不另补空回。裸流和无工具调用不启用该工具补写策略。

主笔查回第 6 楼「约付三两」，并收到指向第 4 楼的核对提示时，只能确定第 6 楼的原话，不能把指向算作已读第 4 楼。若这次没有输出正文，适配器把补写指令和刚才实际送达的附注一起计算窗口。放得下就保留楼号、省略位置和核账说明，放不下则先保原工具页，不替主笔再查一遍。只沿用同一工具轮、同一次结束事件对应的投递，不把附注写回原件或启用额外的实验指引。

AT 主笔读过设定目录、原文或查史页后空停，补写时只复核本次仍实带的已签页。查史页可能保留楼位和核账附注，也可能因余量不足退回原页；两种都要在等待和计价结束后、发送前按原工具槽复核。期间切到另一分支、原修订失效时，不发送补写请求，不追加用量。同号的另一批回执不能代签，已折成工具号的地址也不能恢复内容或授予读权。

沿 `read_tool_result` 补读旧件时，以补写包实际保留的片段为准。即使原件只剩地址，只要续页仍有内容，也要在临发前按该次续读的原号重新核对来源和读权。空页和已经折成地址的续页不触发正文复核。

例如，主笔先查书，收到原条后正常结束却没有正文。普通循环与官方 DSH 都在同一个 `recoveryId` 和工具轮内补问一次，换用独立的 `requestId`。若补问仍正常空停，以 `MODEL_STREAM_INVALID` 结束，不能另开一轮丢掉原条再问，也不能落正文或启动结算。若供应商在补问时直接报错，保留原错。引擎依据本次实际结束事件识别已经补问，不依赖宿主转交前后的请求是同一个对象；这个标记不进入模型请求或存档。未处理空停的自定义主笔仍沿用原来的引擎补问。

工具轮空停后的禁工具补问，以及兼容卡只返回变量协议后的禁工具纠正，都要等回复结束再交正文。即使供应商把禁调要求放在系统指令里、没有发送 `tool_choice`，收到工具调用也以 `MODEL_TOOL_INVALID` 拒绝整份回复，包括先有伴文、最后报 `stop` 的情况。工具不执行，伴文不显示、不落楼、不结算，也不为此重发。供应商中断时保留原错，已发生的用量和结束原因按实际回执记录。正常主笔轮的流式输出不变。

例如，主笔先查寄存票的领回条件，再查截止时间，收到两页后却只交变量协议。纠正时不能再调用工具。以产出这份协议的最后一帧为准，**所有批次合为一组**：每次调用都没有伴文，每个原位都有可复核的设定点读正文，才把原调用和回执按实收顺序放在弃稿与纠正指令之前。按纠正帧的工具声明和输出预留重新计价；即使只差一页的余量，也不能单带最后一批。发送前逐页复核原签，任一页失效就停在发出纠正请求之前。

不从工具账重建点读。末帧混有其他工具、已折页、仅有地址的回执或缺项合读，空停选回旧稿，没有可靠窗口或整组放不下，都沿用不带点读的原纠正包。再次投递不执行工具，也不重复消费续读位置。纠正帧本身空停后，只能沿用它实际带到的页；先前没能带入的页不因补问窗口变大而恢复。

`callContext` 是内部计量字段，不进入消息、工具或供应商 JSON。`scene` 区分 `at`、`lw`、`workshop`，`role` 为真实岗位，`actorId` 仅用于演员，`phase` 与 `toolRound` 说明请求位置。`recoveryId` 串联一次岗位流程，`emptyResponseRetry` 为 0/1；`requestId` 串联同一模型请求的 HTTP 尝试，`httpRetryCount` 从 0 开始。每次实际发送有独立 `callId`，按次保存状态、`finishReason`、用量及延迟；没有上报就保留未知。运行时只提交通道已声明支持的结构化格式，工具与普通正文仍按各自协议收口。

ST 只使用原卡生成边界；即使显式启用兼容 DSH 会话，也不加载 Agent 提示插件或工具。底座不按工坊工具名覆盖历史参数或回执，已由宿主处理过的分页结果不再次分页。桌面绑定的只读子代理用同一请求退避，不从头重跑整段考据；独立 `createSubagentRunner` 仍遵循调用者给定的任务重试策略。LW 的显式 JSON 对象模式仅供已验证通道的无工具请求使用，未验证时提示更换通道或关闭该选项。

离线与后续实测复用 `tests/live-play-metrics.mjs` 的 `playCost`：分列模拟玩家与引擎，按完成轮统计墙钟 p50/p95、Token 和缓存覆盖。相同岗位的首调与续调分列；冷恢复缺失的时间或用量不补零。与原始 `singleTurnMs` 指标并存。AT/LW 定向实测的引擎请求也用以上退避函数，在每次发送内侧记录观测，保留测试的两次传输重试上限。模拟玩家与 ST 运行器的外部恢复单独标记，不算引擎能力。

指定回归和新增 Mock/隔离测试证明上述调用链与错误处理；《凡人修仙传》千条世界书的真实模型长程验收由后续任务执行。

### 千条世界书体检

`audit_worldbook_health({})` 读取当前工作副本全部世界书，返回总条数、启用常驻条数与字数、重复标题、高度重复正文、触发词泛滥及无触发词的非常驻条目，并提供具体条目 ID。常驻超过 15 条或 12000 字、同词用于至少 6 条不同条目、单字触发词均告警；只诊断，不自动改卡。`validate_card_tech` 在候选世界书至少 30 条时附带同源 `worldbookHealth` 摘要，保留既有技术验证含义。

### 作者可调隔离试玩

用 `/play` 排查同名、同号书条时，先看每个问题的 `mode`。只有 `engine` 的 ST 主笔收件有精确记录时，`not-injected` 才能提供 `entryIndexes`。它与 `detail` 的原 ID 数组逐项对应，表示这轮实际选中、却没送进主笔请求的条目在解包书中的零基位置。它不是卡内编辑地址；局改前仍须核对工作稿里的实际来源。模型探针、AT 和缺少位置的旧回执不能靠同号或同文补位。

问题单仅对试玩时的作品、底本和工作稿有效。本机将修订、卡片和工作稿带有的预设一起绑定；不据此认定运行时另选的活动预设。AT 为存档补存历史版本时，只要登记修订和本稿未变，仍可用原问题单。绑定凭据只留本机，未合入目标的检查点试玩不替换工作稿的问题单。

换稿、换源或旧票缺少来源凭据时，`playIssues` 保留原问题并标 `stale: true`，改稿助手不再自动收到，按原问题号立项会在发问前报 `PLAY_ISSUE_STALE`。请选准版本重新试玩。

用 `/play` 连问已保存的作品时，隔离引擎在开档、每次派问和重试前、每次回楼后核对同一底本和工作稿。写入新问题单前再核一次。例如，第一问发出后作者换了稿，已经发生的调用仍计入原轮，第二问不再派出，返回 `WORKSHOP_TRIAL_STALE`。前一次试玩的问题单保留，不能拿混合版本的结果覆盖它。目标检查点的模拟探针不参与这条隔离引擎流程。

ST 隔离连问还会核对开场时实际选用的预设。切换预设、改动所选预设的内容或生成参数，会停止本次试玩并返回 `WORKSHOP_TRIAL_STALE`；已发生的用量照记，旧问题单保留。更改未选项、仅改预设列表里的名称或原值重存，不中断试玩。这项核对只在本次试玩内有效，旧问题单不能证明现在仍选用同一预设。

`createConversationAgentsHost` 接受可选 `runTrial({ runtimeId, workId, engine?, prompts, modelSelection })`。`modelSelection` 是宿主当轮已授权的模型配置，模型工具不能更改它；只使用作品与 prompts 的回调可忽略该字段。仅当回调存在且会话绑定工坊作品时供应 `run_workshop_trial({ engine?, prompts })`；engine 为 `sillytavern|agent-tavern`，prompts 为非空字符串数组。回调读当前已应用工作副本，创建独立试玩存储与会话，返回每轮真实回复预览、实际世界书命中 ID/条数、常驻及关键词注入统计、字数、解析错误和协议泄露；没有运行证据的统计明确不可得，不用静态预测冒充实测。

`createWorkshopTrialRunner({ service, modelSelection?, resolveModelSelection? })` 把已有 `createWorkshopTrialService` 封装成上述回调：开启隔离试玩、顺序提交 prompts、收集真实宿主/模型请求统计，finally 关闭试玩。回调优先用工坊当轮传入的模型配置；直接 Node 调用可在 helper 上固定模型或注入 `resolveModelSelection({ runtimeId, workId, engine })`，缺配置时明确拒绝，不自行选模。可选 engine 决定试玩引擎而不改变工作副本身份；正式存档和正式会话不参与。真实模型调用继续遵守宿主已有配置与授权，Mock 试玩只证明隔离引擎链路和回归。

## Phase C1 & C2：交互、规划、计量、技能、纯 Node 文档提取、PTC 与协作编排

以下模块均位于 `packages/dsh-harness/` 并由 `packages/dsh-harness/index.mjs` 统一导出，纯 Node ESM、零重外部依赖，已自动接线至 `createAgentHarness`（`agent-context.mjs`）与默认工具传输层（`default-agent-tool-transport.mjs`）：

- **结构化交互与计划模式**：`createInteractionStore`（`ask_user_question`：挂起审批/多选/文本问答，支持外部 `submitAnswer` / `cancel`）与 `createPlanStore`（`enter_plan_mode` / `exit_plan_mode`：写入前冻结方案，状态持久化至作用域 JSON）。
- **会话用量与缓存**：`createTokenMeter` 按默认传输层收到的有效 `usage` 逐笔统计，工具续调也单独计入 `turnCount`。总输入、输出与上下文估算锚点保留所有有效回执。`cacheReportedCalls` 只数明确报告缓存读取的回执，`cacheMeasuredPromptTokens` 是这些回执的输入总量；`cacheHitRatio` 为已报命中量除以该输入量。`recentCacheHitRatio` 先取最近 `recentTurns` 笔再按同法算，`lastCacheHitRatio` 只看末笔。没报读取时，单笔 `usage.cachedTokens` 为 `null`，全未报时 `totalCachedTokens` 也为 `null`；无可用分母时比率为 `null`。明确报零且输入为正时命中率是 0。会话统计不改费用账或实际调用。
- **可发现技能与交付物/局部补丁**：`createSkillRegistry`（扫描目录 `SKILL.md` 与 `/技能名` 展开，供应 `list_skills` / `load_skill`）、`createDeliverableStore`（`present_deliverables` 声明结构化产物路径与类型）、`applyTextPatch`（纯文本原子多块补丁）与 `retainHeadTailUtf8`（UTF-8 字符边界首尾截断）。
- **纯 Node 零重依赖文档提取**：`createNovelTextExtractor`（`novel-extractors.mjs`）支持常见 `.docx`、`.epub` 与纯文本/常见压缩流 `.pdf` 原文提取，已作为 `createAgentHarness` 的默认 `extractText`；不依赖 LibreOffice、Poppler 或原生二进制。
- **隔离沙盒脚本分析（PTC）**：`createPtcRunner`（`ptc-runner.mjs`）在隔离 `node:vm` 中供应 `run_code`，仅绑定本会话只读材料与检索工具（严禁写工具/草稿修改/文件系统逃逸），用于单轮批量统计和交叉检索，返回紧凑 JSON 摘要避免 10KB spill 风暴。
- **多 Agent 任务板、长程交接循环、跨会话检索与后台作业**：`createTeamBoard`（DAG 依赖 + CAS 乐观锁 + `writeScopes` 并发写范围冲突告警）、`runRalphLoop` / `runParallel` / `runPipeline` / `runPhases`（`ralph-loop.mjs`，55 轮上下文交接上限）、`createSessionQueryStore`（`session-query-store.mjs`，CJK 2-gram 跨会话检索、`@session` 注入围栏、Markdown 导出与时间上下文）与 `createBackgroundJobStore`（`job_list` / `job_output` / `job_kill` 与唤醒次数防失控上限）。
- **可恢复参数报错契约**：`INVALID_ATTACHMENT_REF`（`attachment-store.mjs`）与未传入 `cardRef` 时的 `AGENT_DRAFT_READ`（`rph-0.2-workshop-agent-tools.mjs`）均显式标注 `recoverableTool: true`，允许模型在同轮工具循环内自纠重试而不中断整轮任务；子代理默认收口上限 `subagentMaxToolRounds = 8` 且支持 `finalizeOnToolLimit: true` 无工具收尾，并对 `AGENT_TOOL_LIMIT` 不做盲重试。

## 工坊会话与只读批处理

工坊普通会话的 run_code 只绑定本轮可见、经过授权与结果守卫的只读工具。脚本占用外层队列，内部读取独立串行，草稿切换或修订变化即中止。本能力不进入自动制作。
