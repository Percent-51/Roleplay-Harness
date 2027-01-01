# 阶段 3B · 工坊与插件接线

调用已认证的 `POST /api/rph-0.2`，请求 `{instanceId,service,method,input}`，读取 `{ok:true,value}` 或 `{ok:false,error:{code,message}}`。工坊方法由 bootstrap 的 `workshopSkills` 数组公告。`scope={runtimeId,workId}`；ST=`sillytavern`，AT=`agent-tavern`，LW=`cooperative-rp-runtime`。`modelSelection={provider,model,reasoningEffort?}`，省略用工坊槽位/主模型。

**确认按钮**：作者看到内容并点击后，POST `/desktop02-approval`，传 `{kind:"agent-proposal",sessionId,proposalId}`，取 `value.confirmation` 作目标 RPC 的 `x-desktop02-approval` 请求头。目标使用最近一次状态中的这两个 ID；资料提案使用 `agents.open` 的会话 ID 和提案 ID。不要后台代取票、沿用旧票或把批准改稿当作批准发布。

## workshopSkills：草稿、问卷与试玩

- `createDraft({runtimeId,title}) → {scope,revision:0,card,draftOnly:true}`，创建独立的原生草稿。`listDrafts({runtimeId}) → {drafts:[{scope,title,revision,draftOnly:true}]}` 仅列这个入口创建的草稿。已有作品从作品库取得 scope。ST/AT 与现有工作副本共用读写，LW 使用标准 `lw-work/v1`。
- `readCard({scope}) → {card,revision,sourceRevision?,sourceChanged?,generation?,authoring?,...}`。`saveCard({scope,expectedRevision,card}) → {saved:true,revision,draftOnly:true,...}`；保留 AT 原有 `helperScripts?`、`initVars?`。对已导入 LW 校验编译；新建 LW 允许保存未完成的中间稿。`audit({scope}) → {scope,revision,budget,missing,conflicts,deadReferences,warnings}`。
- `/grill`：`grill({scope,request,modelSelection?}) → {status:"awaiting_user_answer",interactionId,questions,...}`。每轮 1–3 题，`{id,header,question,options:[{label,description?,recommended?}],allowCustom,multiSelect}`，每题至少两项且恰有一个推荐，推荐必有理由。`answerGrill({scope,interactionId,answers:{q1:"选项原文",q2:{custom:"自填"}}})` 与 `brief({scope})` 均返回 `{constraints:[{question,choices:string[],custom?}],pending:[{interactionId,questions,...}]}`。约束随作品保存，自动进入后续计划与普通工坊对话。再次追问须显式调用 `grill`。
- `/play`：`play({scope,prompts?:string[],modelSelection?})`，默认 1 轮，最多 3 轮。返回 `{scope,revision,isolated:true,engine,mode,rounds,issues:[{issueId,kind,round?,detail?}],...}`。已存在或已保存的 ST/AT 走 `mode:"engine"`，返回 `opening:{messages,errors}`、`rounds:[{round,prompt,reply,replyChars,variables:{keys,changed},display:{projected,browserRendered:false},injection,errors,leaks}]`；`injection.exact` 为真时看实际 `injectedIds/constantCount/keywordCount/notInsertedIds`。临时会话结束即关闭。LW 和刚建且未保存的空白稿走 `mode:"model-probe"`，每轮 `{round,prompt,reply,variables,triggeredIds,issues}` 是模型模拟，不计作引擎回执。两者均不代表浏览器视觉验收。
- `playIssues({scope}) → {revision,issues,scope?,mode?,stale?}`；新单保留当次真实 `mode`，旧单缺失时不得推测；无记录时 `revision:null`。最近一次同修订问题自动进入工坊 Agent 对话。点修复时传 `planGoal({scope,issueId,...})`，不必复制问题描述。再试玩或手改后旧问题可能失效。

## workshopSkills：长程 /goal

1. `planGoal({scope,objective,modelSelection?,maxSteps?})`（或用 `issueId` 代替 `objective`）调用模型拆解，返回下述状态，初态 `awaiting_confirmation`。先展示目标、简报、蓝图、数量门槛、清单、选模和预算；每作品只允许一个未结束目标。需要重拟计划时先取消。
2. **确认** `goal({scope,goalId})` 立即返回运行状态，后台执行。用 `goalStatus({scope,goalId?})` 轮询；不传 ID 读当前目标。`pauseGoal({scope,goalId})`、`cancelGoal({scope,goalId})` 中止在途模型等待并返回落盘状态。`paused` 或 `blocked` 后用新票**确认** `resumeGoal({scope,goalId,maxSteps?})`，从最近检查点开始；`cancelled`、`completed` 不重启。重启遇到未正常收尾的运行态显示 `paused/interrupted`，不自动重新计费。
3. `goalCheckpoint({scope,goalId?,checkpoint?}) → {scope,goalId,checkpoint,card,draftOnly:true}`。0 为启动基线，省略序号取最近稿；保存旧 goalId 可在另开目标后回看。只允许当前完成稿**确认** `applyGoal({scope,goalId}) → {saved:true,revision,draftOnly:true,...}`。合入前复查来源、版本和基线内容，成功后 `appliedRevision` 标记已合入。旧引导卡尚未解锁手编时仍须先完成原引导审批。
4. **确认合入后没有收到结果**：先用原 `scope` 和 `goalId` 查 `goalStatus`，不要重发。若工作稿已保存且仍能核实原来源和该修订，宿主会补记 `appliedRevision`，不会再写一份。没有标记时对照 `goalCheckpoint` 与 `readCard`，保留两份；原件暂缺先恢复来源。确认未写入且底稿未变，才由作者重新确认。工作稿已另存、回滚或变版时，不能只凭内容相同补签，也不要用旧检查点覆盖新稿。

模型请求在编辑或复核中失败时，`blocked` 的 `reason` 和 `lastError` 保留请求错误码。即使预算还有余量，也不自动从头再问；按原 `goalId` 查看最近检查点。排除故障、核实调用和费用后，由作者决定是否重新确认续做。`unknown: true` 时禁止续发。已交稿但缺少原文读据等可修正问题仍按下面的制作步骤处理。
4. **发布是另一次作者决定**。ST/AT 重新读取工作副本后走原工坊 `adoptCard`，新作使用 `source:{kind:"working-copy",...scope}` 和 `mode:"create"`。LW 复核目标 ID 后再使用原 `cardUpgrade.saveLwWork({workPackage:card})`，同 ID 会写回正式作品。目标引擎从不调用以上发布入口。

```ts
type GoalState = {
  scope: Scope; goalId: string; sessionId: string; proposalId: string; draftOnly: true;
  status: 'awaiting_confirmation'|'running'|'paused'|'blocked'|'cancelled'|'completed';
  objective: string; constraints: Constraint[]; modelSelection: ModelSelection;
  blueprint: string; minimums: {characters:number; entries:number; openings:number};
  items: {id:string; title:string; status:'pending'|'in_progress'|'completed'; notes:string}[];
  sourceRevision: number; checkpoint: number; steps: number; maxSteps: number|'until-complete';
  phase: 'edit'|'verify'; audit: Audit & {counts: GoalState['minimums']};
  errors: number; stalled: number; withoutMilestone?: number; feedback?: string;
  reason?: string; lastError?: string; appliedRevision?: number;
}
```

- `maxSteps` 默认 64，正安全整数或 `"until-complete"`；每次启动/续跑独立预算，`steps` 为累计逻辑步（编辑、修补、复核、失败尝试），不是 HTTP 次数。计划中提取的数量是最低值：ST 主卡按 1 人计；AT 统计原生角色、世界书、开场；LW 统计固定角色、`lore.entries/global`、开场。
- 大卡用 `read_author_section` 分页。沿返回的 `next` 续读；数组可先用 `query` 找下标，再指定 `index` 查原文。只有在已知模型窗口内、下一包确实收到新正文或向前推进的查询页时，才不占用本步默认的 4 轮空转额度。重复页、无效偏移和换词反复搜同一段不算推进。显式轮次上限、模型容量、取消、换稿与作者批准的步骤预算仍然有效。
- 例如 `data.character_book` 整本成区时，`path` 仍指向书。若有 `items` 和 `itemPath`，可在原 `section` 内搜索，按命中结果的零基 `index` 单读。返回的 `path` 是条目绝对路径，如 `["data","character_book","entries",1]`；改正文再接 `"content"`。已有数组分区没有 `itemPath` 时，数组就在 `path`。同编号、同文都不能代读，书的元数据仍按整区核对。
- 替换已有分区或其中的条目，须在本次编辑中先收到相应的完整 JSON 原文；只读目录、预览、查到下标或拿到一部分都不够。`GOAL_SECTION_UNREAD` 标出未读位置，该步不生成候选检查点。已经完整直送的字段和按原数组长度追加的新项不要求补读无关分区。计划或复核、上一步和别稿的读据不能借用。
- 每次有效修改独立落盘并重做审计。若先前改稿已同时满足下一项，编辑器可用 `coveredBy:{path,excerpt}` 引用本目标已写入且原稿没有的逐字证据完成该项，不产生空检查点。路径相对作品根；只有 `changes:[]`、`stageDone:true` 且有可定位的新证据才算推进，不豁免最终独立复核或退回后的修稿。清单完结、数量满足、无缺项/冲突/断链、原生格式通过后才进入模型复核。复核退回则继续修改；`warnings` 供人审，不作硬失败。预算耗尽 `paused/max-steps`；连续 3 次空改动 `blocked/no-progress`，连续 3 次错误 `blocked/tool-errors`，连续 12 个编辑步无清单推进或审计缺口新低 `blocked/cycle`。未决调用和持久化故障应核对回执后处理。显式续跑重置熔断计数。
- 旧 `goal/goalStatus/cancelGoal({projectId,...})` 仅保留四块引导制卡协议，详见 `stage210-api.md`。新入口传 **scope**，不传 `maxRounds`。
- 错误：`GOAL_MISSING` 无对应目标；`GOAL_BUSY` 已有目标或切换中；`GOAL_STATE` 状态不允许；`AGENT_GOAL_LIMIT` 预算无效；`AGENT_APPROVAL_REQUIRED` 需对应确认；`GOAL_RESPONSE_INVALID`、`GOAL_IDENTITY`、`GOAL_SECTION_INVALID` 分别为模型格式、身份变更、分区读取错误。`AGENT_DRAFT_CHANGED` / `WORKSHOP_COPY_STALE` 重读并对照检查点，`AGENT_AUTHORING_NOT_SUBMITTED` 先完成引导。`CHECKPOINT_STALE` 检查点无效，`PLAY_ISSUE_STALE` 重做试玩，`WORKSHOP_TRIAL_INPUT` 轮次或输入无效，`PLAY_PROBE_INVALID` 探针缺字段。问答沿用 `INTERACTION_INPUT_INVALID` / `INTERACTION_ANSWER_INVALID` / `INTERACTION_NOT_FOUND` / `INTERACTION_ALREADY_ANSWERED`。

## 查资料与二次确认

`webResearch.testSearch({query,maxResults?,domainHint?})`（设置诊断）、`web_search` 工具、`workshopSkills.research({scope,query,maxResults?,domainHint?})` 保留 `results` 和原摘要，增加 `citations:[{title,domain,sourceUrl,excerpt,query,cached}]`。展示时按纯文本处理。工坊绑定的非空搜索另有 `receiptId`；`agents.run` 有搜索时附 `searches:[{receiptId?,citations}]`。工坊和游玩共用当前宿主最近 100 张回执，缓存命中也会发新回执。`WEB_DISABLED` / `WEB_INPUT` / `WEB_TIMEOUT` 等检索失败返回 `{recoverableTool:true,code,message,cached:false}`。

打开同作品 `agents.open({kind:"workshop",...scope})`。作者核对来源后调 `workshopSkills.proposeResearch({sessionId,receiptId,indices:[0,2]})`，下标从 0 起、非空且不重复。返回 `{status:"awaiting_confirmation",proposalId,revision,summary,diff}`。展示差异，再**确认** `agents.approve({sessionId,proposalId})` 或 `agents.reject`；批准只追加待审条目，正文附来源 URL，`rphResearch` 保留完整引用，ST/AT 兼容行存于 `extensions`。ST/AT 禁用，LW 为 `world_only` 且锁定。`AGENT_EXTRACT_DUPLICATE` 来源已存在；`AGENT_EXTRACT_BOOK` 需唯一可编辑世界书；`AGENT_DRAFT_CHANGED` 重新提案。

待审提案不延长资料读取授权。提案时、批准时和工作稿写锁内落稿前，都按原回执号核对工坊用途、作品、所选下标及顺序和对应引用原值。无法核实时返回 `WEB_RECEIPT_INVALID`（来源当前不可核，请重新选择有效来源），不写稿、不增版，原提案可退回。若恢复授权后原回执和引用仍可核对，作者可重新确认原提案；已清除或被淘汰的回执不能借同文新票续用，须重新选取有效来源并提案。核对不触发搜索。

给已有 ST 或 AT 作品追加资料时，检索回执证明资料来自这部作品的检索，追加提案另行绑定当时的工作稿与正式来源。提案时、批准时和写入工作稿前都要核对来源。换了 ST 正式原件，或恢复 AT 作品时更换登记，即使卡文相同，旧提案也不能继续写入。遇到 `AGENT_DRAFT_CHANGED`，退回旧提案，重新核对当前稿。原检索回执仍有效时，可以重新选择其中的资料另行提案，不必再次搜索。

## 上下文监控

`contextInsight.readSession({runtimeId,workId,sessionId,branchId?,scene})`，`scene=st|at|lw|workshop`，默认分支 `main`。工坊普通对话使用会话 ID，目标/追问/模拟探针用 `author-skills`。`breakdown` 指最新一次，`timeline[].breakdown` 逐发包（旧记录可缺，空会话为 null）。保留原 `composition`、真实用量及缓存率。

- `{basis:"segments"|"estimated"|"unattributed",modules:[{id,label,tokens,share}],top5:[{group,label,tokens,share}]}`。`share` 为 0–1。模块 ID 依次 `system,constant,triggered,memory,history,state,tools,unknown`。Top 5 在系统常驻、常驻条目与历史中按占用降序取最多五项。
- 优先使用已有分项计量；否则依据本次消息角色、结构化字段、附件和工具定义估算，再按真实输入 Token 归一。只存统计与短标签。ST 等已展平成无来源纯文本的消息只能按角色归类，不能反推出具体条目；前端明确标记估算。缺 Usage 时不造调用记录。

## 语音、识图和场景音频

`mediaPlugins.saveProvider({kind:"tts",provider,endpoint,model,voice,dialogueOnly?,key?,retention?})`，`retention=process|machine`，返回设置，`providers[]` 只显示 `keyState` 等元数据。先开启语音。`preview({kind:"tts",action:"listVoices"}) → {status:"ready",provider,source:"provider"|"configured",voices:[{id,name,locale?}]}`；没有标准音色目录的通道只回已配置音色，不当作远端列表。`preview({kind:"tts",text})` 试听，原 `generate` 同适配器，成功为 `{status:"attached",attachment,attachments}`，`attachment={attachmentId,kind:"audio",mediaType,bytes,url}`，url 是字节编码的 data URL。

| provider | endpoint 后拼接的合成路径 | model / voice | 音色目录 GET |
|---|---|---|---|
| `openai-compatible` | `/audio/speech` | 模型 / 音色 | configured |
| `siliconflow` | `/audio/speech` | 模型 / 音色或 URI | `/audio/voice/list` |
| `fish-audio` | `/v1/tts` | model 头 / reference_id | `/model` |
| `elevenlabs` | `/v1/text-to-speech/{voice}` | model_id / voice_id | `/v1/voices` |
| `gpt-sovits` | `/tts` | 文本与参考语言 / 服务端参考音频路径 | configured |
| `http-tts` | endpoint 即完整 POST 地址 | JSON `{text,model,voice}`，响应音频字节 | configured |
| `edge` | `/audio/speech` | Edge 兼容 HTTP 网关模型 / 音色 | `/voices` |
| `azure` | `/cognitiveservices/v1` | SSML 语言 / ShortName | `/cognitiveservices/voices/list` |

`gpt-sovits`、`http-tts`、`edge` 可免密；其他由宿主托管，ElevenLabs 用 `xi-api-key`，Azure 用订阅头。配置错误 `MEDIA_CONFIG_INVALID`。关闭时返回 `{status:"text-only"}`；失败另带 `error:{code,message}`，区分 `MEDIA_NOT_CONFIGURED`、`MEDIA_AUTH_FAILED`、`MEDIA_VOICE_NOT_FOUND`、`MEDIA_MODEL_NOT_FOUND`、`MEDIA_QUOTA_EXCEEDED`、`MEDIA_RATE_LIMITED`、`MEDIA_FORMAT_INVALID`、`MEDIA_NETWORK_FAILED`、`MEDIA_PROVIDER_FAILED`。

`visionBridge.testAnalyze({dataUrl,purpose:"workshop-description",mimeType?,prompt?})` 提取可见外貌与场景；成功 `{ok:true,summary,details,ocrText,uiIssues,model,usage,latencyMs,imageHash,cached}`。按解码字节 SHA-256、提供方、地址、模型与实际指令分区，保存脱敏成功结果，不存图片；并发合并，复用时 `usage:null`。关闭/原生视觉策略仍返回 `skipped`；失败 `{ok:false,error}`，如 `VISION_BRIDGE_IMAGE_INVALID`、`VISION_BRIDGE_NOT_CONFIGURED`、`VISION_BRIDGE_TIMEOUT`、`VISION_BRIDGE_PROVIDER_FAILED`、`VISION_BRIDGE_RESPONSE_INVALID`，不缓存失败。

`sceneAudio.readSettings({}) / saveSettings({minHoldTurns?,playlists?,...}) → {sceneAudio,settings}`。`minHoldTurns` 默认 0，建议设 2–3；`playlists` 默认 `[]`，传入时整表替换，每项 `{runtimeId,workId,tags?:string[],trackIds?:string[]}`，同一作品只能一项，标签和曲目 ID 取并集，未绑定作品使用全库。只筛 BGM，SFX 按当前场景。`select({runtimeId,workId,sessionId,messageId,revision,previousTrackId?})` 按会话记住上次选曲，连续重复同消息不累计；设 2 时首轮选曲、次轮保持、第三轮可换。保持时 `track/tag` 为实际播放项，另带 `{held:true,requestedTag,remainingTurns}`。曲单持久，冷却计数在内存中。`AUDIO_INPUT_INVALID`、`AUDIO_PLAYLIST_EMPTY`、`AUDIO_TAG_UNAVAILABLE` 分别表示设置不合法、曲单无曲、缺场景标签。
