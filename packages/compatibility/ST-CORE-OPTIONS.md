# ST 请求配置、预算与消息操作

引擎页保存的激活 ST 预设、全局世界书和正则，在下一次生成时读取；玩家人设从设置页保存的 `userPersona` 读取，也用于下一次显示刷新。没有配置文件时，宿主继续使用原角色卡、原正则和默认玩家名称。

## 引擎配置与玩家人设接线

`createStShellSession` 接受可选的 `stPreset` / `stPresetFor()`、`globalRegex` / `globalRegexFor()`、`allowCardRegex` 和 `personaFor()`。动态读取函数优先于静态值；`stPresetFor()` 返回原始 ST JSON 或引擎配置中的 `{ preset, generation }` 激活条目，`globalRegexFor()` 返回按配置顺序排列的规则数组，`allowCardRegex` 可以是布尔值或动态读取函数，默认 `true`。全局正则先于卡内正则执行，禁用规则不参与，卡内正则受 `allowCardRegex` 控制，`stCompat.trustCardUi` 不改变这一选择；两组规则都沿原 `placement`、深度和 prompt/display 通道执行。人设返回 `{ name, description, desc, bio }`，描述按 `description || desc || bio` 读取，用于 `{{user}}`、`{{persona}}`、世界书 `match_persona_description` 和预设人设占位符。

`createStShellHost02` 可注入 `engineConfigFor()` 和 `personaFor()`；缺省分别读取 `dataRoot/rph-0.2/engine-config.json` 和 `dataRoot/rph-0.2/ui-prefs.json`。仅缺失文件回到原默认行为，其他读取、JSON 或执行错误向调用者返回。玩家显式关闭 `regex.allowCardRegex` 后，即使开启 `stCompat.trustCardUi`，普通 ST 的生成和显示、直导 ST 卡的 AT 显示与据此生成的行动建议仍只用全局正则。重新允许卡内正则后，关闭界面信任也不取消该选择。显示在重读同档时按当次配置重新投影，不改原文、存档修订或已返回的旧页，也不重新生成历史回复。AT 主笔及 EJS 提示取材、面板与脚本各自的授权不随这个显示开关改变。`createDesktop02RuntimeOwner` 将同名可选读取函数传入 ST 宿主。

开启设定核验（`setting`）时，主笔调用前固定本次的全局规则、单卡开关和人设。核验正文、记录显示结果和提取临时人物或地点都用这一份，回读旧楼或中途改设置不改变本次核验依据。配置了全局规则、单卡关闭或使用动态人设时，新记录的 `publicationDisplay` 标为 `cacheable: false`；换回默认设置后仍从原文重算显示，不沿用这份结果。未启用核验时不新增这份记录，也不补写旧楼。

显示正则读取的是拟保存到本楼的消息变量。完整 MVU 更新后的余额、变化和展示值分别取 `stat_data`、`delta_data` 和 `display_data`。续写保留同楼当前候选的辅助字段，本次协议字段整项替换；新楼和重生成不借旧候选的值。核验一答时，显示规则共用答复到达时已有的本地时刻。随后重读时，查找式、裁剪词或替换正文实际读取时钟或本楼变量，就按本次读到的值显示。即便发表时没命中，跨日后也能命中；同楼迁移后的变量按当前候选显示。未读取的宏不使原缓存失效，随机正文槽仍按原规则选择。重读不倒改当答的核验记录和临时发现。

重生成替换当前楼的回复，不另开一轮。启用 `setting` 时，重生成请求只带本楼生成前已有的临时人物、地点及其保留状态。轮前检查点未记录临时项或设定请求号时，对应一项从空开始，不从被替换的答复补回。例如首稿出现茶摊、改答只出现帐篷，下一问只收到帐篷；切回首稿则恢复茶摊。新发现归这条助手消息的原 ID。每个候选各存自己的发现和设定核验记录；宿主仍按独立的已受理请求账防重。缺少整个轮前检查点时仍不能重生成。

在普通 ST 中，面板用 `setChatMessages` 只切换最后助手楼的已有候选时，已启用的设定核验沿用目标稿同一版本的原后点。临时发现与设定请求号各按该稿实际有无恢复，切回去再续写或重开，下一问都不带弃稿的发现。旧稿未留逐稿审计的，不能借用另一稿的审计。切稿不重跑核验，不改变宿主的已受理请求账。改历史楼不倒拨当前发现；开场、增添新稿、同时改字段或缺少同版后点，不能据此恢复。

续写没有新增玩家楼。启用 `setting` 时，显示规则匹配原回复和续段拼成的整楼，但只允许核验改写续段、结算续段中的操作。例如原楼是“门旁的茶摊。”，接“朝岸上看。”，只匹配 `^朝岸上看。$` 的显示规则不能把帐篷写入下问；只有拼成整楼后才显示的帐篷要能带到下问。

临时人物和地点以同一活动候选续写前后的实际可见文本为准。原先已经显示的发现不补登；原来半句在续写后才构成的发现可以登记。提取发现时保留原换行、可见分段及各独立面板的边界，不能把上一段的“门旁”和下一段的“帐篷”拼成一处地点；行内强调不分段。判断是否增加正文仍用原去标记、压空白后的长度。沿用这条助手消息的 ID 和当前玩家楼数（续写开场为 0），同回合重复提及不算跨回合复用。保留此前已登记的发现；重放同一请求、仅重读或冷开均不追加记录。没有增加可见剧情或期间显示配置变化时，沿原拒绝路径保留旧楼和原记录。若原楼的纯显示规则读取了动态时钟，以答复到达时的同一时刻比较新旧两稿，避免把跨分钟换字当成新增剧情。启用 EJS 的会话保留原预检输出，不为对时再执行模板。

全局世界书按 `worldbooks.entries` 的配置顺序合并到卡内世界书之后，最终按条目 `order/insertion_order` 排序，同排序值保留绑定顺序。保留条目的 `sourceBook`；全局条目内部 ID 带书身份，原 ID 保存在 `sourceEntryId`，避免不同书的数字 ID 串扰递归或 sticky/cooldown。书级扫描默认值继承到所属条目，统一执行预算、`ignoreBudget`、匹配源和 WORLD_INFO（`placement: 5`）正则。`createEngineConfigService.saveWorldbookBinding({ entry, book?, expectedRevision })` 在原绑定格式之外可保存书正文；`readWorldbookContent({ id })` 返回正文或 `undefined`，禁用绑定仍可读取以供编辑。正文位于 `dataRoot/rph-0.2/global-worldbooks/<安全文件名>.json`；删除绑定写 `content: null` 墓碑，并在 `previousContent` 保留恢复正文。绑定文件仍采用 `rph-engine-config@0.2`，只存原 `id/name/enabled` 字段。未启用或正文文件缺失的全局书不参与选择。

旧仅绑定用途的资源 ID 保持原条件；已存在但不能映射安全正文文件名的旧绑定，正文读取返回 `undefined`，不阻断原卡会话。新增正文保存仍要求安全文件名，不能借旧绑定读取数据目录外的路径。

## 激活 ST 预设的消费规则

有效的 `prompts` 与 `prompt_order` 按原启用开关与顺序装配。支持 `main`、`worldInfoBefore`、`charDescription`、`charPersonality`、`scenario`、`enhanceDefinitions`、`worldInfoAfter`、`dialogueExamples`、`chatHistory`、`jailbreak`、`nsfw` 和 `personaDescription` 标准占位符及自定义提示。`injection_position: 1` 的提示以 `injection_depth` 从历史尾部定位，沿指定 `role` 注入；预设正文展开现有会话宏。无激活预设或缺少有效提示顺序时沿原默认装配。

预设 `generation` 优先于同名原始 ST 字段；支持 `openai_max_context/contextLength`、`openai_max_tokens/maxOutputTokens`、`temperature/temp_openai`、`stream/stream_openai` 和 `scanDepth/world_info_settings`。仅在调用方未显式提供 `contextBudget`、`worldInfoBudget`、`scanDepth` 时推导相应配置；显式 `false` 或 `enabled: false` 继续关闭预算。模型采样选项通过 `request.generation` 传给 `model.transport.run({ ..., generation })`；没有采样选项的旧请求不新增该字段。

预设世界书预算按上下文长度计算比例，再应用硬上限。上下文长度可以来自预设，也可以继承调用方显式 `contextBudget.maxContext`；若预设启用了世界书比例或上限但两处都没有有效上下文长度，返回 `ST_PRESET_BUDGET`，不把缺失长度当成 1 token 预算。

## 前端消息动作与返回字段

所有动作沿原 `host.action({ runtimeId, workId, sessionId, actionId, requestId, revision?, modelSelection?, payload })` 入口。`revision` 是投影中的字符串版本；生成动作使用当前 `modelSelection`，和发送消息共用在途保护。失败不发布新存档。

- `message:edit`：`payload: { messageId }` 打开玩家或助手楼的编辑器，包含开场白；返回 `messageMutation.editor: { editId, messageId, text, revision }`。
- `message:save-edit`：`payload: { editId, text }` 保存；`message:cancel-edit` 用 `{ editId }` 取消。编辑保留 `revisions`、同步激活 swipe 正文并重算显示，不修改 HP 或变量状态。
- `message:swipe`：`payload: { messageId, swipeId?, direction?, expectedRevision? }`；指定绝对 `swipeId`，或 `direction: 'prev'/'next'` 切换已有候选。消息正文和槽位数据一起保存；末楼同时恢复相应变量及派生状态。
  - 普通 ST 经典核心已编译双参数结束订阅时，只切换或重选末楼助手已有的回复，读取该稿原来保存的订阅结果。比如首稿从 8 续扣到 7，另稿从 10 扣到 6，切回首稿仍是 `[8,7]`，不是从另稿的 6 增到 7。酒馆助手只传 `message_id` 和 `swipe_id` 选择同一楼时也按原槽核对，同一版的请求轮次 `definitionTurn` 随该稿恢复，未记录的仍留空。开场、混合改值、没有原检查点或版本不符的稿不从别处补记录；世界书核稿仍要求当前楼与所选槽一致。
  - 通过状态编辑或助手变量接口把当前余额从 6 改为 5，以上订阅的 `old.stat_data` 读到 6，`next.stat_data` 读到 5。仅写备注、改历史楼、写聊天等独立变量或把当前值再设为 5，不重算本次订阅，也不为旧档补记录。历史楼的改动仍可由下一次合法读取获得。
  - 助手用 `setChatMessages` 改称呼、备注、隐藏或正文时，如果末楼仍是同一助手的同一稿、这份消息数据和当前账没变，且同版结算与当前检查点一致，就保留该稿的订阅。例如扣款 10→6 后给开场换个称呼，末楼仍记录 `[10,6]`，切走再回来也一样。正文修改仍按原约撤下旧正文的更新提示。混写候选组、换角色或缺依据不能靠这条规则恢复旧结果。
- `message:continue`：`payload: { messageId?, expectedRevision? }`；缺省目标是末楼，目标必须为最后一条助手消息。请求保留原助手楼在末尾，不插入玩家楼，预算将目标助手楼计为固定提示。预设提供 `continue_nudge_prompt`、未开启 `continue_prefill` 且未设置 `continue_nudge_enabled: false` 时，在目标助手后附带续写提示。续写执行 EJS 后拼接原正文，记录 `operation: 'continue'` 修订，同步激活 swipe；仅结算新增续写中的变量更新，避免重放原正文中的累加操作。
- `message:regenerate`、`message:confirm`、`message:cancel` 保留原确认流程；重新生成保留原修订并新增 swipe 候选。

`project()` 的 `messages` 中有候选的楼层增加 `swipeId` 和 `swipeCount`；`messageMutation.targets[].kinds` 按实际楼层能力声明 `edit`、`swipe`、`continue`、`regenerate`，`actions` 提供对应 `message:*` 标识。前端根据这些字段显示控件，不需要解析存档中的 `swipes`。会话直接调用方法为 `editMessage(messageId, text, options)`、`switchSwipe(messageId, options)`、`continueMessage(messageId?, options)` 和 `regenerate(messageId, options)`，选项包含 `requestId`、`expectedRevision`。

### 统一界面接线仍需前端窗口完成

当前 `packages/client/runtime-shell/play-gateway.mjs` 的 `messageMutation.targets[].kinds` 校验仅接受 `edit/delete/regenerate/retry`，会拒绝本批返回的 `swipe/continue`；消息修订校验仅接受 `edit/regenerate`，续写后的 `continue` 修订也会被拒绝，消息映射还需要保留 `swipeId/swipeCount`。前端窗口须扩展这三处消费契约，再将候选切换和续写按钮接到上述 action；本批后端不移除真实能力字段或改写修订含义来绕过校验。对应验收入口是 `st-default-message-operations.test.mjs` 的 canonical React 默认路径，以及本批宿主测试。

参考/复用自：SillyTavern 1.19.0 `public/scripts/PromptManager.js`、`public/scripts/openai.js` 和 `public/script.js`（SillyTavern contributors，AGPL-3.0）；自写理由：预设消费和消息变换绑定本工程已有同步规则执行、EJS 边界及原子存档 owner，不移入浏览器全局状态。

## 显式预算优先于预设

长局需要控制请求窗口时，在现有 `createStShellSession` 调用中传入预算；没有激活预设且未传入预算，或显式设为 `false` 时，继续发送全量可见历史。

```js
createStShellSession({
  // 现有 compiled、scope、model、commit 等绑定保持不变。
  contextBudget: { maxContext: 32768, maxOutputTokens: 4096, countTokens },
  worldInfoBudget: { maxContext: 32768, budgetPercent: 25, budgetCap: 8192, countTokens },
  personaDescription: '玩家的人物设定',
});
```

`countTokens(text, message)` 返回同步 token 数；世界书调用只传文本，请求消息调用同时传消息供宿主计入角色、名称和协议开销。未提供时沿本工程 CJK 字符计价风格保守估算，消息另计协议开销；估算器不代替模型 tokenizer。

## 历史只裁请求，不裁存档

请求可用预算是 `maxContext - maxOutputTokens`。系统、角色、示例、当前世界书、深度提示与尾指令先保留，历史从最新消息向前装入，第一条放不下的消息及更老消息退出窗口；最终仍按时间顺序发送。固定提示本身超过预算时返回 `ST_CONTEXT_BUDGET_EXCEEDED`，不截断作者定义，也不发送超预算请求。`contextBudget.enabled: false` 同样关闭裁剪。

`is_hidden === true` 的楼层不进入请求或关键词扫描，保存和楼层身份不变。世界书预算选项和六类匹配源见 [共享世界书接口](st-compat/worldbook/README.md)。普通世界书正文与 EJS 世界书读取都执行 `channel: 'prompt', placement: 5` 正则。

## 角色深度提示与六类关键词来源

角色原件的 `data.extensions.depth_prompt.prompt` 在非空时注入；深度默认 4，角色默认 `system`，支持 `system`、`user`、`assistant`。内容先展开会话宏，再执行 EJS，深度从可见历史尾部计算。关键词扫描按每条目自己的 `match_*` 开关分别纳入角色描述、性格、深度提示、场景、作者备注与 `personaDescription`；未开启的来源不会触发条目。

## 随机宏随提交保存

宏的具体格式见 [内置宏](st-compat/MACROS.md)。会话以 `sessionId` 为默认 seed，在工作副本中消费随机游标，只有成功提交才保存；生成或提交失败不推进，恢复存档与重生成复用原检查点。宿主可以提供固定 `now`（日期或返回日期的函数）以回放时间宏。

EJS `getwi`／`getWorldInfo` 只在实际读取条目时，在既有 QuickJS 沙箱中调用同一宏实现；未读取的条目不消费随机数。一次模板及其嵌套读取共用本轮随机游标，成功求值返回新游标，由会话连同正文原子提交；错误或提交失败时丢弃工作副本。`roll` 与 `random` 推进游标，`pick` 沿原生固定 hash 选择，不消费游标。显示求值使用独立工作副本，不改变保存态。

共享 EJS 渲染器的现有调用不需要额外参数。ST 会话通过可选 `macroContext` 数据传入宏、历史、变量、格式化时钟和随机工作副本；渲染器仅在该选项开启时返回 `macroSelection`。

普通 ST 世界书分两条路径。`getwi` 读到条目时先应用该条目的 WORLD_INFO 正则，再展开宏并执行模板。直接插入的普通条目先展开宏供预算和递归使用，选中后才应用 WORLD_INFO 正则。若正则替换本身写入模板，在原 EJS 授权范围内用本条 `world_info` 求值一次再送给主笔；新产生的文字不反向触发别的词条，也不重抽概率。宏、捕获带回的字面模板标记不因此获得执行资格。原书自带模板仍按原有流程处理，求值结果不重跑。

抽到或选中不等于插入。已有概率回放中的 `injectionTrace` 按本次最终提示的位置记录；正则模板求值为空、预设没有采用该位置时，不记作已送达。抽签、选中身份和冷却仍按原选择保存。

顺序参考：[SillyTavern 1.20.1](https://github.com/SillyTavern/SillyTavern/blob/591f1ebe/public/scripts/world-info.js#L5301-L5451) 的选择与插入、[ST-Prompt-Template](https://github.com/zonde306/ST-Prompt-Template/blob/49bc7edb/src/modules/handler.ts#L201-L265) 的最终提示求值。

参考/复用自：SillyTavern 1.19.0 `public/scripts/openai.js:populateChatHistory`、`PromptManager.js`、`world-info.js`、`macros.js` 与 `public/script.js` 的深度提示接头（SillyTavern contributors，AGPL-3.0）；自写理由：现有同步选择器、注入器和原子会话保存已有独立接口，按本地行为适配，不移入浏览器全局状态或新依赖。完整许可沿 `st-compat/worldbook/LICENSE.upstream` 供应。
