# 阶段 2.10 · 桌面宿主接线

认证 `POST /api/rph-0.2`，沿用 `{instanceId,service,method,input}` → `{ok:true,value}` 或 `{ok:false,error:{code,message}}`。`scope={runtimeId,workId}` 使用本机作品库身份，ST=`sillytavern`，AT=`agent-tavern`，LW=`cooperative-rp-runtime`。以下都是宿主接口；客户端负责选择文件、展示提案、控制 iframe 生命周期。

## 游玩偏好与渲染

- `personalMemory.readSettings({})` / `saveSettings({applyPlayerMemoryToPlay:boolean})` → `{applyPlayerMemoryToPlay}`，默认 true，控制 AT writer 和旧 LW narrator 的出站偏好。ST 按作品单独启用 `preferences`，默认关闭，使用历史裁剪后的剩余预算。仅取[个人记忆适用范围](../memory-service/personal/README.md)内的 writing-preference 和 rule-note（最多 6 条/2000 字，过长项跳过）。偏好会发送给所选模型；关闭后下一次发包生效，历史已发请求不能撤回。不会作为剧情写入存档。`PERSONAL_MEMORY_INPUT`。
- `engineConfig.readRenderDepth({runtimeId})` / `saveRenderDepth({runtimeId,renderDepth,expectedRevision})` → `{revision,runtimeId,renderDepth}`。ST/AT 独立，未设置返回 null（保留旧策略），0 全部，正安全整数 N 只激活最近 N 层；不裁历史消息。与引擎设置共用 revision，`ENGINE_CONFIG_INPUT` / `ENGINE_CONFIG_STALE`（重读后再编辑）。

## 文件与素材

- `feedback.createPackage({type,description,attachments?})` 延续 [2.9](stage29-api.md)，附件可混传原收件夹文件名或 `{name,base64}`（不含 data URL）。附件类型与限额见 [3C](stage3c-api.md)。返回 `{path,entries:[{name,bytes}]}`，仅本地 ZIP，文本脱敏，匿名编号；图片保留原字节，分享前检查画面与元数据。`FEEDBACK_INPUT` / `FEEDBACK_ATTACHMENT` / `FEEDBACK_LIMIT` / `FEEDBACK_STORAGE`。
- `library.addAsset({...scope,category,name,base64})` → `{asset}`；`listAssets({...scope,assetId?})` → `{assets}`，默认只列元数据，指定 ID 才附 base64。`removeAsset({...scope,assetId})` → `{removed:true}`。asset=`{assetId,name,category,mediaType,bytes,width,height}`；category=`portrait|expression|background`。与反馈相同的三类图片、单张 5 MiB。两处均核对签名与尺寸头（单边 ≤16,384、面积 ≤4,000 万像素），不做完整像素解码。`LIBRARY_WORK_NOT_FOUND` / `LIBRARY_ASSET_INPUT|LIMIT|NOT_FOUND|STORAGE`（后缀共用 LIBRARY_ASSET_）。

## 工坊快捷技能

`workshopSkills` 复用当前草稿、逐行提取与单次审批。`/extract` 分开审原文与批准写稿，`/audit` 只读，`/goal` 只运行已授权的有限自动制作。AT 原生 Helper 写回使用原生 `originalHelper.scripts/character`；未提供的字段不删除。

### 原生 AT 写回

`workshopSkills.readCard({scope})` → `{card,revision,sourceRevision?,sourceChanged?}`。`saveCard({scope,expectedRevision,card,helperScripts?,initVars?})` → `{saved:true,draftOnly:true,revision,changes,...}`。与 `/api/rph-0.2/workshop` 的 `workshopCardRead/Save` 共用工作副本与 CAS。只存草稿；发布仍须原采纳流程。`WORKSHOP_COPY_STALE` 重读，`NATIVE_EDIT_CONFLICT` 重新核对作品身份，`NATIVE_EDIT_TYPE` 检查输入。

ST 传完整 card。AT 要从读取的 card 合并，并将编辑过的组单独传在 input 顶层：`helperScripts:[{id,name,content,data:object,enabled?:boolean,...}]`、`initVars:{[key]:JSON值}`。脚本按稳定 id 合并原扩展，未提供的组保留，显式 `[]` / `{}` 才清空该组；停用脚本保留但不投放。读 `card.originalHelper.{scripts,character}`，缺省空。把编辑器的字符串化 data 解成对象，变量按作者原类型提交，不能把 UI 行数组强转成键值表。旧客户端若仅发丢了编辑内容的 card，宿主不能推断未发送的改动。

### /goal：自动制作有明确终点

沿用引导制卡项目（ST 草稿、可选 AT 试玩目标），先补齐简报并设置 `auto_draft`。`workshopSkills.goalStatus({projectId})` → `{guide:{sessionId,phase,busy,autoDraft?:{proposalId,revision,running,progress?},...}}`。作者核对简报后用 `POST /desktop02-approval {kind:"agent-proposal",sessionId,proposalId}` 取得 `value.confirmation`，作为 `x-desktop02-approval` 请求头。`goal({projectId,sessionId,proposalId,modelSelection?,maxRounds?})`：1–4，默认 4，按成功回读的内容块计，非物理请求数；返回 `{status:"completed"|"paused"|"cancelled",progress:{maxRounds,rounds,step,title},state,...}`。运行中并行查 goalStatus，看 `autoDraft.progress`。`cancelGoal({projectId,sessionId,proposalId})` → `{cancelled:true}` 表示发出中止，以原请求终态及版本为准。已确认落盘的块不回滚；暂停后须取新提案重新授权。`AGENT_GOAL_LIMIT`、`AGENT_APPROVAL_REQUIRED`、`AGENT_DRAFT_CHANGED`、`CREATOR_PROJECT_BUSY`、`CHECKPOINT_STALE`。不授权自动采纳、任意改卡或连跑模型到满意为止。

### /extract：两次人工确认

1. `workshopSkills.novelImport({name,base64})`（纯 TXT、UTF-8/GB18030，≤20 MiB）→ `{projectId,revision,lineCount,chapters,...}`。`novelRead({projectId})` 回读，`novelPreview({projectId,startLine,endLine})` 看绝对行号。保留原工坊端点。
2. `novelExtract({projectId,expectedRevision,startLine,endLine,names,requestId,continueFrom?})` 仅发送选段（1–200 行且不超过 6,000 个 UTF-16 单元）和 1–6 个原文人名，返回项目及 `proposal:{proposalId,facts:[{id,line,excerpt,viewers,kind,text,supersedes?}]}`。每次抽取用新 requestId，失败先回读。`novelConfirm({projectId,expectedRevision,proposalId,factIds})` 只认可勾选项；审批头按上节取得，sessionId 用小说 projectId。`novelReject({projectId,expectedRevision,proposalId})` 放弃。`NOVEL_DISABLED|TXT|SIZE|EVIDENCE|SELECTION|APPROVAL|REVISION|DUPLICATE` 等沿用小说工坊前缀。
3. 当前作品的 `agents.open({kind:"workshop",...scope})` → `{sessionId}`（已有会话可直接用）。`workshopSkills.proposeExtract({sessionId,projectId,expectedRevision})` 用小说**已审** revision，目标由会话绑定。→ `{status:"awaiting_confirmation",proposalId,diff,...}`。`agents.pendingProposals({sessionId})` 可看差额。`agents.approve({sessionId,proposalId})` 使用本次作品会话的另一张审批票，返回 `{status:"draft_applied",draftVersion,draftOnly:true,...}`；或 `agents.reject({sessionId,proposalId})`。未批提案随会话结束，已审原文与批准后的工作副本持久化。`AGENT_DRAFT_CHANGED` / `WORKSHOP_COPY_STALE` 须重读，`AGENT_EXTRACT_DUPLICATE` 不重复追加。
4. 每次只转当前审定段。例如，连续审到第 13 段时，可以将第 13 段单独追加到作品。提案、批准和工作稿写锁内落稿前，都要核对项目读权、当前审定修订、段间续接、这段的原句、姓名与事实。批准和落稿复核须与提案时的审定段一致。第 14 段还在待审时，第 13 段仍可用；一旦第 14 段通过，旧提案返回 `NOVEL_REVISION`，请退回并按最新审定段重新提案。读权撤销时不写稿，恢复后若审定段未变，可重新确认原提案。按时点试问和组合编排仍至多合取 12 段。按人物和知情人组织为带原句、行号、类型、来源修订的设定条目；不覆盖人物档案、不凭同名授予知情权。ST/AT 条目初始停用；LW 标准 `lw-work/v1` 新条目仅世界可见且锁定。作者复核后再配置触发和可见性。`workshopSkills.readCard({scope})` 也可读 LW 工作副本；LW 采纳继续由作者在既有作品编辑流程显式操作。`AGENT_AUTHORING_NOT_SUBMITTED` 请先完成引导制卡；`AGENT_EXTRACT_BOOK` 表示 ST 世界书容器歧义或损坏；`WORKSHOP_TRIAL_RUNTIME` 表示目标格式不支持。

给已有 ST 作品追加设定时，宿主会记录提案时读到的正式原件、版本和工作稿。读稿后、批准时和保存锁内都要核对这份依据。即使卡文相同，换了原件或版本也不能沿用旧票。遇到 `AGENT_DRAFT_CHANGED`，请在原会话退回旧提案，重读作品后重新提案。

给已有 AT 作品追加设定时，提案绑定作品库登记修订 `sourceRevision`。批准和写入工作稿前都要核对该修订。恢复作品时若重新登记了存档目录，即使卡文和卡片版本没变，也要退回旧提案、重读再提。只补入旧存档引用的历史版本，不改变当前登记修订，原提案仍可按原条件确认。

### /audit：静态设定体检

`workshopSkills.audit({scope})` 或工坊 Agent `audit_work({})` → `{scope,revision,budget:{constantEntries,constantCharacters},conflicts,deadReferences,missing,warnings}`。仅查静态声明：重复 ID、同标题异文候选、明确的条目引用、必填与常驻正文字符；不以字数冒充 Token，不判断自然语言真伪，不把 LW 动态事件条件判成死链接。
