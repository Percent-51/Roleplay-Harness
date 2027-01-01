# ST Shell 单请求 EJS 契约

一次提示组包独占一份只读输入投影和一个按需创建的 QuickJS 运行时。依次执行卡片字段、实际命中的世界书条目（含递归新命中）、开场、作者注、预设、人物与续写提示。递归重扫不重复执行已渲染条目。条目的 `world_info` 和嵌套调用参数只属于该次调用。

`define(name, value, merge = false)` 返回前值；支持点路径、函数、数组追加和对象合并。后续模板与嵌套 `getwi` 可见先前定义及临时变量，函数通过 `this` 读取当前上下文。定义不能覆盖读取接口或宿主绑定。变量写入仅限本次沙盒，不提交存档；宏随机游标按实际执行顺序交还组包器。

历史按本次深度重新投影，用户输入的身份宏改变正文时单独处理。宏上下文只保留 `lastMessage`、`lastUserMessage`、`lastCharMessage` 所需的原文，聊天读取 API 仍有全部可见楼。会话只缓存当前冻结原书（至少 512 条）的正则结果、标题与 ID 索引、主书名册及查找顺序；书修订、卡规则、全局规则、开关或身份宏变化即重建。可变覆盖书走完整路径。动态宏、嵌套模板和执行结果不跨请求复用。重生成、换档、分支、回复及显示均不继承请求 VM。独立 `render()` 仍为单次调用；`display` 不提供定义和变量写入接口。正常结束、取消或错误均销毁上下文，未授权时不执行模板。

普通 ST 主笔发送和重生成拿到本次主书名册时，按标题或正则使用 `getwi`（或 `getWorldInfo`），先按 `getWorldInfoData()` 的顺序查主书：深度降序、order 升序、uid 降序，三者相同保留原位先后。两条同名的值班记录即使在文件里晚班在前，若早班排序在前，两个读口都会先找到早班。

写明书名只查该主书，包括标题、正则和数字。比如只有合并书里有“旁注”，`getwi("通勤", "旁注")` 返回空；`getwi("旁注")` 和 `getwi("旁注", { label: "附记" })` 都省略了书名，可以在主书未命中后按原顺序查当前已可见的合并行。显名限制依据固定 ST-Prompt-Template `d6f520d` 的 `src/function/worldinfo.ts:260–295`、`src/function/ejs.ts:321–345`；省名数字的回落则保留本项目已有约定。

传数字 UID 时，先按 `uid ?? sourceId ?? id` 查主书中原本就是该数字的行，同号取原位第一条。没有直接命中才按名册回查：纯数字串转成安全整数，缺号用角色筛选前的原位，另保留被 `sourceId` 遮住的数字 `id`。只有一条符合且仍是原行、原号时，才按该数字给嵌套模板的 `world_info.uid`；两条都能补成同一号或原位依据已失时返回空，不猜、不借同号外书。只有省略书名且本书无候选才沿原顺序取已可见的合并行。未提供名册的调用沿用原匹配；指定未提供的书仍取空。

查找用本次投影的来源和次序，不重排 `worldbooks[0].entries` 或改变选书。临时交换数组中的条目时，`getwi` 仍按原次序找留在表内的原对象，读取它当前的题名、正文和嵌套模板。外书改成同名、删去 `sourceBook` 或用同文新对象顶替原行，均不能取得本书身份。临时改动不影响名册快照或下一问。

## 临时变量：已有座号 0 也算占座

`setLocalVar('座号', 0)` 后再执行 `setLocalVar('座号', 7, {flags: 'nx'})`，第二次返回 `undefined`，后面的模板和 `{{getvar::座号}}` 仍读到 0。拒写不新建局部表或消息槽，也不通知宏更新。普通 ST 同一问内按实际渲染顺序共享；另起一次求值就重新读输入。

- `setvar` 的 `nx` / `xx` 分别要求合并缓存中没有 / 已有这个键。`nxs` / `xxs` 则以同选项的 `getvar` 在指定域读到的值是否为 `undefined` 判定。0、`false`、空字符串和 `null` 都是已有值。`n` 或省略条件直接写。原输入缺失和作用域限制照常检查。
- 成功后默认或 `results: 'new'` 返回新值；`'old'` 返回合并缓存里的写前值，即使写的是局部域；`'fullcache'` 返回本次缓存本身。`setvar` 可直接传条件或结果字符串，`setLocalVar` 用选项对象。
- 指定 `index` 时，先解析键下的 JSON 文本，数字形式的索引按数字取位，其余保留原键。缓存和目标域各保留自己的其他项。`merge: true` 从缓存旧值合并：数组之间追加，对象合并时整项替换嵌套数组。给 `undefined` 且未合并时删除该项。
- 如果聊天变量里同时有 `"货.座":7` 和 `"货":{"座":2}`，`setLocalVar('货.座', 0)` 先改局部表中已有的完整键。后条 `{{getvar::货.座}}` 读到 0，嵌套值仍是 2。删除完整键后，这个宏输出为空，不去嵌套对象取值。写前没有完整键时，EJS 仍按路径写，宏只同步实际改动的根。方括号和带 `index` 的 JSON 文本也按写前的局部表判别。
- 甲条用 `setLocalVar('箱', [1,2])` 放入的数组，在同一次求值中也由缓存引用。乙条用 `setvar('箱[0]', 7, {scope:'cache'})` 原位改动同一路径的共享对象后，丙条正文与嵌套 `getwi` 的 `{{getvar::箱}}` 都读到 `7,2`。若乙条直接替换缓存整根，或者写的是输入时已经分开的副本，局部表仍为 `[1,2]`，宏也仍显示 `1,2`。
- 本次局部写入 `null` 或空数组时，`getLocalVar` 仍能区分原值；普通 ST 的 `{{getvar::箱}}` 按原数值转换显示 `0`。用 `undefined` 删除后，宏才读不到这个键。空字符串仍显示为空。

这里只改本次沙盒内的值，不补宿主跟踪编号、不写回聊天或原楼。显示模板仍没有这两个写入口。对照见 `tests/compatibility/st-ejs-local-write.test.mjs`。

## 正式游玩容错

正式游玩入口显式开启 playMode。工坊预检、独立会话与渲染器默认严格。坏正则按规则、阶段和原序号记诊断，跳过该条后继续。获准的模板求值失败时丢弃局部输出、移除模板标签及未闭合尾段，只保留外围文字。下一独立条目使用新沙箱，不继承失败上下文。诊断仅交给宿主后台，不写入提示、玩家正文或存档。取消、骰池授权及额度错误仍阻断。未授权的模板不执行。

## 脚本诊断与同步骰池

`compiled.pendingRuntime.scriptDiagnostics[]` 仅在有待处理或禁用脚本时出现。`dependencies` 来自脚本语法树，`embeddedHints` 仅是内嵌文本线索，`blockers` 标明禁用、远程依赖、协议不支持或未授权等原因。`pendingRuntime.rollPool.entryIds` 是启用世界书中的直接调用提示，不代表命中或授权。均不运行脚本，不改变 `mvu.pending`、`helperScripts` 或 `variableUpdate`。

宿主在已授权 EJS 的会话上另传 `authorizeRollPool(grant): boolean | Promise<boolean>`。校验可信用户许可与当前 `scope` 五维、`definitionRevision`、`worldbookRevision`、`scriptId: 'ejs.prompt'`、`digest`、`capability: 'script.rollPool'`、`version: 1`，并检查 `expectedRevision` 仍有效。它和 `assertAccess(grant)` 均返回 `true` 才启用；调用前、实际抽取后发模型前与提交前复验。缺授权时不安装接口，撤权报 `ST_ROLL_POOL_DENIED`。卡片和存档不能授权，骰池不授权事件更新、脚本下载或模型请求。

只在提示组包中提供冻结的 `globalThis.MvuHelper.rollPool(count)` 与 `rollPool(count, null, 'PRE')`，返回独立 d20 整数数组。每次 1–64 枚，每组包最多 64 次；签名错误报 `ST_ROLL_POOL_ARGUMENT`，超额报 `ST_ROLL_POOL_LIMIT`。不推定第三方自定义哈希、日志、设置或结算规则。模型回复和显示刷新都不能调用。

`message.rollPoolReceipts[swipeId][]` 随候选一起 CAS 提交，含 `version/generationId/entryId/renderIndex/ordinal/pool/dice` 和可选 `requestId`。`entryId` 为外层条目 ID，其他模板为 `null`，嵌套调用按实际执行序号区分。相同作用域、版本、入楼修订、输入与候选产生同一确定性抽取，未提交重试无需保存随机游标。已提交的 `requestId` 再用报 `ST_ROLL_POOL_REPLAY`，应读取原楼。重生成另建槽，续写追加，切槽、显示和冷开直接保留回执。该字段不进入后续模型历史。

## 接线与验证

宿主沿用逐卡授权，给 `createStShellSession` 传入 `ejsRenderer: createSandboxedEjsRenderer()` 即可。包装器若只实现 `render`，保留原来的单次隔离行为；要复用会话，须原样转发 `createPromptSession(data, options)`，包括 `macroContext`、`signal`、`rollPool` 和可选 `preparedBook`。只有支持后者才应转发 `prepareBook`。由组包器按顺序调用 `render(source, { extra, selection })`，在 `finally` 中 `close()`。中止信号到达时关闭会话；同步计算由 QuickJS 线程 CPU 预算中断，不能靠同一事件循环上的定时器抢占。

世界书模板失败时保留 `ejsOriginal` 和 `ejsError.{code,name,message}`，另附 `ejsError.{worldbook,entryId}`。可用条目编号和错误原因定位缺失依赖；失败不触发生成或存档提交。外置脚本提供的对象不因模板获准而自动加载。

- `node --test tests/compatibility/st-ejs-request.test.mjs`：百楼、千条世界书、十个模板，计数真实替换和 VM 启停；另验递归、变量、预设顺序、跨档隔离与中止。
- `node --test tests/compatibility/st-shell-heavy-cards.mjs`：本地原卡专项，需本机 Edge 和现有离线卡池。可用 `RPH_ST_POOL`、`RPH_CARD_SOURCE`、`ST_CARD_CORPUS_INDEX` 指定根与索引。回环桥只连接当前测试会话，生成使用确定性回复；单独的世界书覆盖探针在冷开后运行，不改原件。受限卡验证失败原因和未提交状态，不计作可玩通过。
