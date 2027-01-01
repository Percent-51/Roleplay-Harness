# 世界书按需注入

从卡片原始 `character_book` 生成当前请求的注入计划，不把整本书当作系统提示词。

普通 ST 壳按[原生扫描与递归](https://github.com/SillyTavern/SillyTavern/blob/591f1ebe607ef8939317be695b4c6235b98ae4fc/public/scripts/world-info.js#L5340)逐字段读取当次活动预设：只有 `world_info_settings` 明确给出 `world_info_depth` 或 `world_info_recursive`，才用该项的有效值（含 generation 和会话显式覆盖）优先于嵌书书头。条目自己的扫描深度仍最优先，0 有效，null 继承。未配置的字段仍按书头和原有回退处理，不从出厂预设补值。

会话与预演共用 `stActiveWorldbookSettings`。只在本次选择中生效，不改模板读取、原书、存档或低层直接调用。混书时全局行仍按原书头继承，递归是整次扫描共用的开关，有外书参与时不覆盖。工作台、声明式卡和扩展书包不参与此覆盖。

```js
const request = buildStWorldbookPrompt({
  book: card.data.character_book,
  history,
  scanDepth: 4,
  context: { beforeCharacter: systemMessages, character: characterMessages },
});
// request.messages 发给模型；request.trace 留给宿主审计。
```

## 行为契约

- `history` 是调用方按时间从旧到新提供的扫描历史。裸选择器只扫描传入的正文，不自行运行正则或改写消息。
- 普通和种子选择器允许调用方提供同步的 `contentForMessage(row, index)`。只在构建扫描缓冲时对实际窗口内可见行取文本；`index` 是原历史索引，输入校验、插入和 trace 仍使用原行。多个深度及递归可能读取同一行，调用方负责复用本次结果。AT 普通酒馆源用它复用本轮提示投影，其他来源不传时仍取 `row.content`。
- 普通 ST 壳用本次可见聊天行的发送正则结果（含本轮输入）供普通和种子选择器扫描。沿用原行身份、顺序、深度与授权；某行被替换为空仍占一行。原件里确实写进发送通道的文字可以触发，纯展示美化不能。原始历史、身份宏位置、脚本和模板输入保持原有语义；发送正则只投影一次，扫描不额外运行脚本或 EJS，也不消费主笔历史专用的拒包清理结果。深度、正文、授权或规则变化时以当次投影为准。工作台来源、声明式方言与 AT 的扫描约定不随此项改变。
- 行为依据：SillyTavern/SillyTavern release 591f1ebe607ef8939317be695b4c6235b98ae4fc（1.20.1，AGPL-3.0）`public/script.js` 的 coreChat → chatForWI、`public/scripts/extensions/regex/engine.js` 的提示通道及 `public/scripts/world-info.js` 的扫描缓冲。复用本项目现有投影和选择器，不引入上游浏览器环境或第三方扩展实现。
- `is_hidden === true` 的楼层不进入关键词窗口，也不占扫描深度；扫描 trace 保留其余楼层在原历史中的索引。
- 六个 `extensions.match_*` 标志按条目开启对应的 `globalScanData` 字段：`match_character_description` → `characterDescription`、`match_character_personality` → `characterPersonality`、`match_character_depth_prompt` → `characterDepthPrompt`、`match_scenario` → `scenario`、`match_creator_notes` → `creatorNotes`、`match_persona_description` → `personaDescription`。同时支持原生顶层 camelCase 标志。未提供的源为空；源只供开启该标志的条目扫描，`scanDepth=0` 不扫描这些源。
- 启用的 `constant` 条目每次选入，包括空历史和 `scanDepth=0`。禁用条目不选入。
- 普通条目至少命中一个 `keys`；支持 `/pattern/flags` 正则键、多主键、副键四种 selective logic、大小写和整词匹配。正则键的 flags 优先于大小写选项。
- 扩展字段 `extensions.scan_depth` 有权威优先级：`null` 继承书/宿主设置，即使同一条目的顶层 `scanDepth` 是 `0`。没有该扩展字段才读取顶层兼容别名。
- 有效扫描深度为 `0` 时，关键词只匹配空串。聊天、角色资料、额外注入的扫描文本和已激活条目的递归正文都不能触发该条；例如 `/^$/` 仍可命中。常驻和仍在生效的黏性条目照常判断，概率、延迟和禁用条件不变。普通 ST 与 AT 共用这一选择规则；分类导出在导入时已归一为 `null` 的项仍继承深度。依据是 ST 1.19.0 `WorldInfoBuffer.get` 在拼接扫描材料前返回空串。
- `insertion_order` 升序，同值保持原条目顺序。位置读取 `extensions.position`，支持 `before_char`/`0`、`after_char`/`1`、`at_depth`/`4`，以及 `system_top`。系统顶部条目在宿主系统和角色消息之前，不映射为角色前条目。
- 普通 ST 壳处理世界书正文正则（正则位置 `5`）时，只有显式的插入位置 `4`／`at_depth`／`atDepth` 使用条目的请求深度。优先扩展字段，再取条目字段，未填深度为 4；不按当前聊天长度截短。最浅、最深限制都含端点。其他锚点和未填写位置不提供正则深度，示例前的插入位置 `5` 也不是深度锚点。模板读取仍使用原有正则与宏投影。依据为上述 ST 版本 `public/scripts/world-info.js` 中的 `regexDepth` 与 `public/scripts/extensions/regex/engine.js` 中的深度判断；普通 ST 书按 [591f1ebe 的激活与插入顺序](https://github.com/SillyTavern/SillyTavern/blob/591f1ebe607ef8939317be695b4c6235b98ae4fc/public/scripts/world-info.js#L5301-L5451)：非模板正文先展开宏，按此判断作者预算和递归；选择结束才对要插入的正文做 WORLD_INFO 正则。删掉的原词仍可触发，新增词不反向触发。替换为空不插入消息，不撤回已激活条目及其递归效果。模板只允许成功求值的输出参与递归，不能扫描源码。
- `2`/`an_top`、`3`/`an_bottom` 是作者注释前／后；采用 `context.authorNote` 的 `content`、`depth`、`role` 与 `enabled`。默认遵循 ST 作者注释的空正文、深度 4、system 角色和开启状态，关闭时记录 `author-note-disabled`。条目自己的默认 `depth=4` 不改变角色前／后位置或注释锚点。
- `global_note` 使用作者注释后槽位，与 `an_bottom` 一起按原 `order` 排序；`user_top` 在最后一条原始 user 消息前插入 user 角色条目，没有 user 消息时记录未注入。`5`/`before_em`、`6`/`after_em` 放在 `context.examples` 示例消息前／后；没有示例时仍保留这个位于角色资料后、聊天前的锚点。
- AT 的传统卡已支持 `global_note`/`user_top`/`assistant_top` 方言映射，继续保留这些入口的原角色、锚点与映射 trace。声明示例前／后位置的传统卡导入时，把原 `mes_example` 保存到兼容声明的 `examples`，不再并入角色 profile，交给同一组装器夹在位置 5／6 之间；示例模板沿既有 EJS 沙箱求值。
- 位置缺失、`null`或空白字符串时，使用动态尾默认：`at_depth`、`depth=0`，放在本轮最后一条原始对话消息之后，不进入角色静态前缀。原角色与插入顺序保留，条目携带的默认`depth=4`不生效。trace额外记录`positionDefaulted:true`、`originalPosition`与`positionDefaultReason:'missing'|'empty'`。这是对未填写位置的兼容默认；显式但不支持的位置仍要求对应执行器。
- 深度从最新消息向前数：`0` 在最后一条消息后，`4` 在最后四条消息之前；历史不足时放在对话开头。同深度条目共享原始对话锚点，前一个注入不会改变后一个的层数。
- 输出保留条目 ID、原索引、命中的 key、实际扫描消息索引/身份、插入位置、请求消息索引和实际深度。内容、源书和历史均不原地修改。
- 作者规则产生的条目、注入消息和 trace 均标注 `source:'author-rule'`。后续补读层可在自己的候选上标注 `source:'supplement'`，不能修改作者条目的命中结论或原插入锚点；本入口不生成补读候选。
- 空正文保留 `empty-content` 选择证据但不创建空提示消息；原书保持原值。
- 概率（非 100%）、竞争组、递归及 sticky/cooldown 由 `buildSeededStWorldbookPrompt` 消费。默认 ST 与 Agent-Tavern 请求入口连接同一个消费者，使用会话种子及已提交游标；直接调用数组入口而未连接消费者时保留原 `ST_WORLDBOOK_SHIM_REQUIRED`。`delay` 按 ST 的原始聊天消息数门槛生效：消息数小于该值时抑制条目，到达该值后正常匹配，不另建计时器。向量检索仍要求外部执行器。
- 竞争组支持逗号分隔的多个组、权重、优先覆盖和关键词计分；活跃 sticky 优先于计分与抽样。所有抽样使用同一会话种子和游标，失败请求不提交游标或时效，重生成从该回复的生成前检查点重放。
- **先按同轮候选计分，再定各组的优先项和权重。** 玩家说“夜到渡口”，一条同时参加“船期”和“潮汛”的规则命中“夜”“渡口”，得 2 分。即使它随后在“船期”输给优先项，“潮汛”中只得 1 分且开启计分的规则也已落选。交换这两个组名的书写顺序不改变分数。单条关闭计分只让自己免于低分淘汰，仍参与组内最高分比较；同一条落选只记一次。
- 普通 ST 和 AT 的 ST 兼容选书共用同一条规则：**激活看展开词，竞争计分看原词**。主副词激活时展开当前身份宏、去掉两端空白；组计分时在同一轮、同一条的扫描文本里匹配原始关键词，每一项单独计数。比如玩家阿舟说“阿舟到渡口”，两条都以“渡口”入围。第一条的副词若是“阿舟”，多得一分；若是 `{{user}}`，副词仍命中，但原文没有这串宏，打平后才按优先标记或权重选。无竞争组的条目（包括仅作分类的顶层组名）不因此互斥。
- `constant` 只绕过关键词，不绕过概率；概率拒绝的常驻保留请求 trace 的 `probability-rejected` 与 `probabilitySelection`，并将 `entryId`、百分比 `probability`、`[0,1)` 的 `roll` 和 `rejected-by-probability` 保存到 `execution.trace`。没有此类拒绝时不新增字段，旧执行存档仍可读；详见 `docs/entity-and-worldbook-trace-20261202.md`。
- 声明式原载体的顶层 `group` 是分类，源组名保留于 `categoryGroup`；`extensions.group` 明确指定 ST 竞争组，不能被分类规则消掉。
- 递归扫描仅追加本请求成功条目正文，已选条目只注入一次；`prevent_recursion` 不成为扫描源，`exclude_recursion` 不在递归阶段匹配，失败概率不重抽。所有递归阶段共用 seed/cursor。
- **后扫按激活优先序读，最终提示按插入顺序排。** 同轮可供后扫的条目先读活跃的 sticky，再按 `order` 从高到低，同值按原位。各轮依次追加，`recursionSourceIds` 按相同次序列出来源。比如“渡口”优先级 100、“夜航”优先级 50，两条都入选时，后扫可匹配 `/渡口\n夜航/`，最终提示仍先放“夜航”。开启预算或让其中一条通过概率检查，不改变这两条的相对顺序。
- **同一轮是一个扫描段。** 同轮正文之间只用换行；不同聊天行、各笔额外注入、各轮递归段之间按 ST 的规则用换行加 `U+0001` 分隔。如果先有“渡口”，下一轮才靠它触发“夜航”，`/渡口\s+夜航/` 不能把两轮拼成一次命中。两句来自同一轮或同一笔注入时仍能匹配。分隔符只供扫描，不写入主笔消息或预算正文。
- 组内落选只对本次扫描有效。比如“快船”和“渡轮”都能响应“渡口”，快船靠优先标记胜出却没通过概率检查。本次不会改选渡轮；如果另有一条已生效的设定触发递归，渡轮可以重新匹配。快船不再抽概率。对应组已被占用、禁止递归匹配或扫描次数已用尽时，不会因此多收一条。落选本身不增加扫描次数。
- **同轮拆组，跨轮比较先入选条目的完整组名。** 按 SillyTavern 1.19.0 的读法，`船期, 潮汛` 和 `潮汛` 在同一轮都参加“潮汛”的竞争。若前者先入选，下一轮才命中的 `潮汛` 仍可入选；反过来，先入选的 `潮汛` 能拦下后来同时参加两组的条目。只在本次请求确有后续扫描时才有这个差别。
- `extensions.delay_until_recursion`（顶层别名 `delayUntilRecursion`、`delay_until_recursion`）遵循 ST 原生延迟档位：`false`/`0` 不延迟，`true` 为档位 1，数字为档位值。延迟条目在初始扫描完全跳过，不做关键词匹配、不抽概率、不注入；进入递归且当前档位达到其档位后才执行原关键词、副键、概率、竞争组与位置规则。活跃 sticky 绕过延迟门。
- 档位按全书非零值去重、升序排列，初始预置最低档；普通递归仍有新增条目时保持当前档位，停止时才切换下一个档位并继续递归。数字不是第 N 个扫描循环，例如唯一档位 5 在首次递归就可参与；只有一个 `true` 档且未启动递归时始终不生效。多个档位剩余时，ST 会在普通扫描结束后主动开启下一个档位，即使 `recursive_scanning` 未开启。`max_recursion_steps` 限制包括初始扫描在内的循环总数，未到达的档位不注入。
- 延迟不等于跨聊天轮次等待，也不锁存初始关键词命中。递归扫描时重新匹配原聊天窗口与已成功注入的递归源。trace 的 `recursionDelay` 记录请求档位、当前档位与扫描阶段，未放开的条目记录 `recursion-delayed`，不创建提示消息。
- sticky/cooldown 执行记录与正文同提交保存。sticky 在 `start < history.length < end` 时强制选择、不重抽概率，也不刷新到期时间；到期时有 cooldown 的条目开始冷却。失败、重生成及冷启从原快照／楼层恢复效果和游标。详细完成条件与原卡验证见 `docs/shared-worldbook-mechanisms-20261201.md`。

## ST 兼容能力表

| 能力 | 当前执行路径与边界 |
| --- | --- |
| `delay_until_recursion` | 已支持布尔与数字档位、扩展字段优先级、初始抑制、档位升序放开、最大循环限制、sticky 绕过；与现有关键词／概率／位置执行链共用，不另建扫描器 |
| `recursive_scanning`、`prevent_recursion`、`exclude_recursion` | seeded 消费者支持；普通数组入口启用全书递归但未连接消费者时仍要求 shim |
| 概率、sticky、cooldown | seeded 消费者支持；未连接消费者的旧入口保留对应 shim |
| 消息时效 `delay` | 已支持消息数门槛，与递归延迟是两个独立字段 |
| 单一／多个竞争组、`use_group_scoring` | seeded 消费者支持权重、override、关键词计分；使用同一 seed/cursor |
| `vectorized` | 未支持，实际参与的条目仍报 shim |
| persona／角色描述、性格、depth prompt、scenario、creator notes 匹配标志 | 通过 `globalScanData` 支持逐条目扫描；未开启的源不参与匹配 |
| 位置 5／6（示例消息前／后）、`global_note`、`user_top` | 共享选择器与消息组装器支持；示例与角色资料分别传入，作者注释槽位及原消息锚点保留 |
| 位置 7（outlet）及未知位置 | 未支持，仍报位置 shim |
| `triggers`、`characterFilter`、`automationId`、激活 decorators | 共享执行链未执行这些原生过滤／自动化规则，保存原字段不表示支持 |
| 最少激活数量／递增扫描深度、原生扫描结束事件改写 | 未实现对应原生阶段与事件接头 |

递归延迟来源：`SillyTavern/public/scripts/world-info.js`（本地 1.19.1）的 `checkWorldInfo`，档位准备、延迟门及切档分别位于 4754–4761、4860–4873、5129–5148。该分支的最小兼容改造保留 ST 档位算法，来源和 AGPL-3.0 原文见本目录 `NOTICE.md`、`LICENSE.upstream`。

## 接入责任

本模块仅提供数据层 API，入口为 `packages/compatibility/st-compat/worldbook/index.mjs`。宿主的请求组装者调用 `buildStWorldbookPrompt`，返回 `{messages,entries,trace,matched}`，不需要自行排序或计算层数。旧首切片门面可委托 `selectStWorldbook(book,messages,options)` 保留数组接口，再以 `insertStWorldbook` 组装；不要自行对不断增长的 chat 使用 `splice(chat.length-depth)`。显示层不得拿注入后的消息重新扫描。

语义核对来源：本地 ST 1.19.0 的 `public/scripts/world-info.js`（扫描窗口、关键词、字符书字段转换与位置定义）。实现为独立浏览器 ESM，不加载外部宿主或执行卡片脚本。

## 按模型窗口启用世界书预算

```js
const request = buildSeededStWorldbookPrompt({
  book, history, selection: { seed: sessionId, cursor: 0 },
  worldInfoBudget: { maxContext: 32000, budgetPercent: 25, budgetCap: 6000, countTokens },
});
```

`worldInfoBudget` 未传或为 `false` 时沿用全量命中行为。开启时，预算为 `Math.round(maxContext * budgetPercent / 100) || 1`，默认比例 25；正数 `budgetCap` 限制预算，0 表示无硬上限。同对象接受 `world_info_budget`、`world_info_budget_cap` 原生键名。`countTokens(text)` 是同步文本计数函数，以保持共享选择器的同步接口；不传时使用 `estimateStTokens`，沿用项目估算：CJK 字符各 1 token，其余按 UTF-16 长度每 4 单位 1 token，结果向上取整。宿主需要模型精确计价时注入 tokenizer。

预算检查沿本地 ST 1.19.0 的顺序：竞争组筛选后按活跃 sticky 优先、`order` 从高到低逐条做概率和预算检查，最终注入仍按原升序。累计候选正文带换行，达到预算（`>=`）时拒绝当前条目并停止后续普通条目的概率与预算消费；`ignoreBudget` 或 `extensions.ignore_budget` 为真的条目仍可放行，其正文仍加入累计计价。没有预算余量时不启动普通递归；未开放的递归延迟档位沿原算法继续。预算拒绝不启动新 cooldown/sticky。

`trace`（数组选择入口可传 `recursionTrace`）记录 `reason:'token-budget'`、`disposition:'budget-rejected'`、`messageIndex:null` 和 `budgetSelection` 的 `budget`、`tokens`、`overflowed`、`ignoreBudget`；成功条目的 trace 也记录其预算判据。参考/复用自：SillyTavern contributors：本地 1.19.0 `public/scripts/world-info.js:WorldInfoBuffer.get/checkWorldInfo`（AGPL-3.0）；自写理由：保留本项目同步扫描器、可回放抽样及提交时效，只改造既有选择链，不加载浏览器宿主。

## EJS 世界书与显示接线

ST 会话由宿主传入 `ejsRenderer` 后，开场、角色资料、系统提示、示例、尾指令、作者注释及命中世界书在既有 QuickJS 沙箱执行。`getwi`／`getWorldInfo` 只读本请求捕获的书快照，引用正文先经过 WORLD_INFO 提示正则与宿主宏，再执行模板；嵌套引用继承当前模板参数。递归只扫描成功的模板输出，不扫描模板源码。玩家输入和已提交模板输出不再次求值。

显示消费者启用 EJS 时，使用 `await session.displayMessageAsync(message)`，包括开场、显示正则生成的模板与作者面板模板；语法、运行、超时错误携带原文并拒绝该次投影。`displayMessage(message)` 继续提供同步旧投影。桌面宿主当前仍调用同步入口，需由桌面负责人接通异步读取后才能验收模板显示；宿主不传 renderer 的关闭合同保持有效。

模板执行复用既有 EJS、Lodash 与 QuickJS WASM；默认 200 ms 线程 CPU 时间、32 MiB。引擎初始化不计入执行预算，模板上下文装载、编译和执行计入预算；并行调度的等待时间不计入，死循环仍中断并保留 `ST_EJS_TIMEOUT`。CPU 计时使用宿主 Node 的 `process.threadCpuUsage`（本地 Node 24.20.0 已验证）；无宿主写入、文件、网络或模块加载接口，静态资源闭包保持原列表。AT 请求与模型正文的 EJS 已共用此沙箱及读取上下文，显示正则生成的 EJS 仍需 AT 引擎负责人接线。

`setLocalVar(key, value)` 与 `setvar(key, value, { scope })` 只修改本次模板求值的变量副本；点路径与数组下标沿 Lodash 语义处理，写入同时更新本次 `getvar` 的缓存，嵌套 `evalTemplate`/`getwi` 共享这些值。局部、全局、初始与消息域均不回写宿主；后一次独立 `render` 从新的输入快照开始。缺少宿主域快照的既有只读 API 仍报原错误，局部 setter 可在本次求值中创建局部表。

MVU 开场中的 `<initvar>` YAML 使用既有初始化读取器，在新会话中覆盖世界书初值；它不属于 JavaScript 更新命令。完整初始化标签从命令体中剥离，剩余命令照常解析，未闭合标签和坏 JavaScript 保留语法错误。初始化读取错误通过会话诊断接口保留，沿原初始化读取器逐块处理语义执行。
