# 外部聊天与资产迁移 · 离线契约

入口 `index.mjs` 只读文本或 UTF-8 字节，不接路径、网络或授权。先体检，指定目标后再生成计划。两步都不写档、不执行脚本、正则或提示词。

```js
import { inspectExternal, projectExternalChat } from '../compatibility/external-chat-migration/index.mjs';

const inspected = inspectExternal(bytes);
const { report, asset } = inspected;
if (inspected.kind === 'chat') {
  const plan = projectExternalChat(inspected, {
    runtimeId: 'sillytavern', workspaceId, workId, sessionId, initialState: compiled.initialState,
  });
  // AT 改用 { runtimeId: 'agent-tavern', workspaceId, sessionId, pack }，pack 为已绑定原生作品包。
}
```

`inspectExternal` 返回冻结的 `{kind,report,preservedUnsupported, ...}`。`report` 含 `format,label,branchCount,floorCount,alternativeCount,hasVariables,hasState,hasSummary,warnings,unsupported`；楼数按各分支实际消息数求和，含系统楼与重复前缀，备选不含当前回复。诊断按类别汇总数量和首个位置。`preservedUnsupported.source` 是通过安全检查的完整 JSON 值（JSONL 为按文件顺序排列的记录），只供归档、对照和恢复，非字节级副本。不要把它作为宿主配置、HTML、模型上下文或可执行扩展。失败抛出含 `code,message,line` 的错误；行号从 1 起，目标错误无源行时省略。

聊天 `format` 为 `st-jsonl`、`branches-jsonl` 或 `messages-jsonl`。`activeBranchId` 指向 `branches[].id`；每支独立保存 `parentId,forkFloor,metadata,messages,latestState,summaries,chatMetadata`。分支记录为完整历史，不拼接父线，不把外部楼数当成目标消息 ID。只接受单根无环、清单与数据一一对应的树。`messages[]` 中 `floor` 从 1 开始，`swipeId` 从 0 开始。`hasState` 包括非活动候选；`latestState` 只采选中楼层，优先楼层 `variables` 选中槽，再取 `data.stat_data`、`extra` 或该候选详情，向前追至聊天级快照。摘要只采聊天、分支、楼层与选中槽，不把其他候选写入当前记忆。

资产 `kind:'asset'` 返回 `asset`，按 `format` 读取：`worldbook` → `worldbook.entries`；`regex` → `regexScripts`；`prompts` / `st-preset` → `preset,options`。`report.itemCount` 为条目数。正则 `global/character` 是归属，缺 `placement` 时匹配输入与输出；未知方向请先核对禁用提示。简洁预设是提示片段，不能直接替代包含历史标记的完整模板。资产只供预览，仍需选择作品、作用域和启用策略。

`projectExternalChat` 只接收本进程体检原件，返回 `{runtimeId,activeSessionId,branches,preservedUnsupported}`。每支含 `sourceBranchId,parentId,forkFloor,session,warnings`，`session` 是经现有 `createPortableGameSession` 校验的 `portable-game-session/v1`。宿主提供新 `sessionId` 给根，其他分支按清单顺序分配后缀 `-b1` 起，均须符合原 `identifier`（最长 96 字符）；不采用外部 ID 作为路径。计划的 `parentId` 仍是源 ID，原生档的 `parentSessionId` 重绑到目标父档。冲突和不完整计划不得部分落盘。

### 确认前展示的目标差异

- **ST**：`session.nativeSave.records` 与 `jsonl` 同源；`chat_metadata.rph_st_shell` 载入状态、作者注释和聊天变量，`extra` 仅组装已知楼层字段。原生 `unused` 占位名用楼层署名或可选 `userName/characterName` 替代。无快照时使用宿主给的 `initialState`，没有则为空对象并警告。正文与候选发生分歧时保留两者，缺索引或空候选见 `report.warnings`。
- **AT**：首个助手楼作开场，否则另用目标首开场并提示。相邻玩家和助手楼配对，独立回复为 `triggerOnly`，独立玩家/系统楼用 `commandMessages`，末尾玩家楼保留为 `pendingInput`。空正文只封存。状态按原 `before/after` 链校验，非回复楼快照放在共享边界；不匹配的旧快照有 `AT_HISTORY_STATE` 提示。`settled:true` 仅表示历史关闭，不伪造旧结算或记忆回执。原生 `parent.turnId:null` 不推测分叉锚点。每支另有 `handoff`、`memory:{suggestions,canRebuild,requiresConfirmation}`。
- **拒绝导入**：`ENCODING/JSON/DUPLICATE_KEY/DEPTH/NUMBER` 对应编码、语法、重名键、超过 128 层、非有限数或不安全整数；`UNSAFE_KEY/CREDENTIAL` 需清除保留键或凭据。`FORMAT/METADATA/MESSAGE/BRANCH/WORLDBOOK/REGEX/PRESET` 要修正结构。`NOT_INSPECTED/TARGET` 需重新体检或绑定目标。`AT_STATE` 要先解决最新快照与作品变量表冲突。原生校验会展开所有轮前轮后快照；单支状态序列化合计超过 64 MiB 时以 `AT_CHECKPOINT_SIZE` 阻断，等待宿主支持分批校验，不按楼数截断。目标身份、包和原生保存校验沿用仓库原错误码。

## D8–D11 宿主接线清单

1. **D8 体检**：受权文件入口限大小，后台线程调用体检。宿主保管原件，双端只取报告、分支树、活跃指针和分页预览。跨进程、冷启动或输入变化须重新体检，不能信任客户端回传的对象。
2. **D9 ST**：新迁入只绑定所选 `.png` 作品的正式游玩版本。通过原 ST shell 存档 owner 新建 typed 档；不要把外部 `extra` 直接展开进消息。首存之外，宿主重建 JSONL 时可能只保留 shell 元数据；原始记录另存只读附件。需另接作者注释频率、世界书计时器、历史回退检查点及完整 MVU 协议授权，不能把状态快照当完整协议。
   正式宿主读取当下已采用的版本，不取未采用草稿。各支分别保留原有选中状态快照；没有快照的分支使用这一版的初值，仍报 `NO_SNAPSHOT`。计划后换版，写入前或激活前复核失败即撤销本批，重新预览。已有正式版本时，每支只记 `rph_st_card_sync` 的 `version` 与 `bookSource`，冷开仍读该版；后来新建游戏使用当时的新版本。无正式版本的旧来源仍不写版本绑定，不追补旧档。绑定只说明在本机选用了哪一版，不证明外部聊天原来使用该版。
   新迁入的每支存档都把 `rph_branch` 放在首记录第一项。只打开一条线，分支树也能列出未打开分支的父档、回合数与修订。回合数沿游玩历史的楼层分组计算，外部 `forkFloor` 不换算成本机 `forkTurn`，也不补造 `forkOrigin` 或选稿位置。原生消息行不改，首记录与 JSONL 同步。
   一次迁入多条 ST 分支时，宿主在每支首行的 `chat_metadata.rph_st_import` 记 `{group,target,parent,children}`。`group` 是这批新生成的 UUID，其余三项分别是本地档号、本地父档号（根为 `null`）、本批直接子档号数组。只取已校验和重新编号的目标树，不采信来文同名字段。它只说明迁入时的关系，不证明子档继承了父档哪一楼，也不授予执行或读取父档的权限。单支不添加，旧档不补记。
   同工作区、引擎、作品、会话和分支重存时保留该记录；此后在游玩页或存档管理中另分一支，只按本机分叉记录新来源，不复制原批次或原来的 `main_chat`。备份时根可单独保留，缺少子档不使父档失效；包内的迁入子档须有同批直接父档及双向对应的记录。
   生成正式迁入计划时，每支都要能通过存档管理的读取检查。分支没有消息，或某楼正文与选中的候选不一致，整批在确认前停止（`MIGRATION_INPUT`），指出分支清单中的位置和适用的楼号。可继续体检、预览和核对原稿，不写入任何一支或附件，也不自动替玩家选稿。只在未选稿有快照不妨碍迁入；同文多稿仍按原选中槽取值。

   **迁入旧话与作者注释的来源。** 旧话保留正文，读档、切稿、预检和下一问都不能把它当作本卡的模板。第一条助手消息即使叫 `opening`，也不因此获得作者开场的执行资格。迁入的作者注释同样是资料；保留原启停、深度和角色。关闭的注释不求值，不因去掉整项而启用原本不应插入的书条。

   新 D9 计划按每支实际投影，在首行 `chat_metadata.rph_st_external_history` 记 `{version:1,messageIds:[…],authorNote?:true}`。只列本支迁入的宿主消息号，含系统楼、隐藏楼和无候选的楼。有迁入注释正文时另记 `authorNote:true`，与是否启用无关。只认宿主从该批原生记录生成的限制，不采信外来同名字段，不依赖分支组、换稿凭据、编号格式或正文相同。它不进入楼层附加字段、会话回滚点、脚本、模型或迁入回执。

   新迁入的 ST 分支若把 `note_interval` 设为数字 `0`，即使注释正文为空或缺省，也要在 `rph_st_shell.authorNote` 保留 `{enabled:false}`。它只记录关闭状态，不产生注释正文或 `authorNote:true` 来源标记。重开后，注释前后的 `an_top`、`an_bottom` 书条仍可入选、参与递归和计时，但不插入下一问。已有正文的注释保留原字段；其他频率、缺省设置和旧存档沿用原约。

   换稿、改稿和续写不把原楼旧话变成模板。续写区分旧前缀与新段；正则捕获、宏插值及面板再次投影也不能把旧话变成作者指令。原生开场、规则自带的模板及新回复仍按原授权处理。重开、分支另存和受管备份恢复保留限制，只随实际保留的楼和注释裁剪，截掉的楼号不转给新楼。无此记录的旧档不按内容补签。

   **下一问引用迁入资料。** 例如卡片提示写“回看：{{lastCharMessage}}”，旧话里写着模板标记。应当把这句话原样交给模型，不把引用结果当作本卡新写的模板。三种最近消息宏按本次真正取到的楼号判断；发问刚添的玩家楼不等于上一条迁入楼。这个范围内的聊天变量和消息变量也只提供值。

   在角色字段、深度提示、预设和书条中，沿本次宏展开的实际位置辨别插入值。即使只插入普通字或空串，跨过该位置拼成的表达式也只保留文字。另处由作者完整写下的表达式仍在原来那次投影中处理，同文不互认。主提示和后置提示若已用过这样的引用，预设采用卡片覆盖时复用已完成的文字；禁止覆盖时仍取预设自己的原文。宏开关、顺序、抽选位置和递归选书阶段不变。

   **正则显示和书条插入。** 例如迁入记录为“潮位：七尺”，替换规则把“七尺”放进一条模板表达式，即使替换后看似完整，也只显示替换后的文字。如果作者另写一条完整表达式，仍在原位置处理一次。这两种来源既不能按文字是否相同区分，也不能只核表达式的开头。

   旧楼的显示按实际替换位置区分规则原文和插值。空捕获也是插值。迁入后的新楼可以继续用原账；当显示规则实际读出本楼变量时，读值也只作文字。未命中的声明不改变本楼读法。后续规则只改了前后缀时，未受影响的完整作者表达式仍在原处处理。

   书条以本次实际引用旧楼或读入变量的一条为单位。若同一条混合新问与旧话，不能按同文把捕获值归给其中一边；没有独立来源的拼接也只保留文字。未引用这些资料的书条、单独引用新问和无迁入标记的旧档不因此改变。后续规则能原样包裹先前完整的作者表达式；只有原位置可核、整段未改的拷贝保留原资格。删改或拼接出的标记不再求值。书条最终替换仍在选书后，不反向参与递归。正则生成的面板只用这次投影，不因正文里还留着标记再读一次；卡片另行声明的消息模板按原授权独立处理，标识同名也不能替代来源。

   **末楼换稿。** 新迁入的 ST 原末楼是多稿助手（包括唯一的开场）时，纯换稿应与同支直接选该稿迁入一致。正文、消息顶层 `stat_data`、活动 `data.stat_data`、当前账和各稿变量逐项对照。即使每稿都有独立快照，切稿也不执行封存的开场指令，不给任何稿补结算点或按稿分叉资格。已有合法结算点仍按原约保留。

   分槽 `variables` 的显式状态优先，其次是未分槽 `variables` 或楼级覆盖，再看该槽候选详情。空对象 `{}` 是快照。若仍缺值，依次取本支较早楼最后一份有效快照、该支聊天头或迁入时的目标初值；只恢复当前账，不给该槽补值。

   只有本机迁入计划能在首行 `chat_metadata.rph_st_swipe` 写入来源。它与分支组头、会话快照和作者变量分开，不接收来文同名字段，不进入迁入预览和回执、脚本、面板、提示或模型。私人整作备份保留受管档头。有效记录为 `{version:1,work,target,messageId,floor,count,missing,selected,revision,source,base?,overlay?}`，依次标明本地作品与档号、实际助手号、原楼号（从 1 起）、原稿数、缺少独立状态的零基槽号（升序）、当前零基槽号和本档修订。`source` 为已绑定的 `{version}` 或本机原件的 `{origin}`（原游玩源身份的 JSON 字符串）。

   每稿都能从自己的槽位取得状态时，`missing:[]`，不得带 `base`，也不回查前楼。候选详情即使都有状态，只要实际取的是共用覆盖，就仍按缺少独立状态记录，不能凭两值相等改判。`missing` 非空时必须有 `base`，对较早楼只记 `{kind:"message",floor}`；共用覆盖、聊天头和目标初值分别用 `shared`、`chat-metadata`、`target-initial`，记一份 `{kind,state}`，不按槽复制。

   玩家换稿和助手只提交候选号走同一判断。甲→乙→甲→乙与直接选乙迁入一致；先迁入乙再选甲、选回乙也一样。原档、原版、原末楼、候选和当前账都能核对，且没有后续依赖，才在同一保存事务中复核来源并推进选稿与修订。离开使用共用覆盖的槽时，还原其原位候选值，包含未选稿的读取也应与直接迁入相同。原槽来自已被过滤的详情、不能从保留的候选信息还原时，只记失效标。

   单纯离开再打开本档不失效。混改不能当纯选；改名、改稿、产生后续进度或另存不转授，失效标为 `{version:1,invalid:true,messageId}`。只有能从原档确认受保护楼已被截去，才在截短后的档中省去该标记。带标但不能证明可切时以 `ST_HISTORY_CHECKPOINT_REQUIRED` 拒绝，保留原稿、账和修订。

   原档或保留该楼的副本只改名或备注、编辑更早的楼、切换早楼候选，或更改聊天、角色、脚本变量及本档世界书时，实际改动会保存。原本没有结算点的迁入末楼仍不补点，缺失的变量槽也不会因此变成 `{}`。末楼自身的变量校正、已有的结算点按原约处理。

   **整支另存与指定稿另存。** 当本机迁入标记指向没有结算点的末楼时，整支副本继承本档当前账。例如，当前有 31 盏灯，把早楼换成写着 32 盏的候选后，原档和副本仍各有 31 盏。末稿缺失的快照保持缺失。截取更早的历史、指定候选另存仍须各有原来的依据。原生会话、旧无标档不因候选齐全或编号相同而补记来源。

   **切稿时的显示和附加变量。** 例如甲稿的徽记为 `null`、乙稿为蓝，未分槽 `variables` 指定红。即使两稿各有自己的状态，切到乙后也应由乙显示红，甲恢复 `null`。按直接迁入同一稿的顺序，先取 `extra.data`，再取楼级 `data`，接着合入该稿自己的变量，最后由未分槽的 `variables` 覆盖同名键。前两层只认 `delta_data`、`display_data`、`initialized_lorebooks` 和 `schema`。`stat_data` 单独按上面的状态来源恢复，显示和附加变量不入账。

   宿主在原首行凭据中按需加 `overlay:{defaults?,variables?}`。每个实际用到的默认键只存一份 `{value,slots}`，`slots` 是缺少该键且取用此默认值的零基槽号，严格升序。共同覆盖用 `variables:{键:原值}`，只记会影响结果的非状态键；被它盖住的默认键不另记。没有用到的部分连同空的 `overlay` 都省去。离槽时撤销本槽借用的默认键，按原 `swipe_info[].variables` 还原覆盖前的自有键或缺位。未选稿、原候选详情与当前稿都应和直接选该稿迁入时一致。

   缺键与自有的 `null`、`0`、`false`、空串不同。空变量对象 `{}` 会停住 EJS 回查，缺槽则可能继续向前。新附键需要改变变量表长度时，只有未分槽来源及原候选详情能证明应保留的槽位，才撤去由活动稿临时撑出的尾部。只靠楼级默认无法区分原表较短与显式尾部 `null`。若长度有歧义、被覆盖的原键只在被过滤的详情中，或无法辨别空对象与缺槽，迁入保留活动稿和原账、只记失效标。两种切换都在写前拒绝，不借另一稿补值。

3. **D10 AT**：用绑定版本的 `createSessionStore().restoreSavedSession(session)` 导入，不绕过原 JSON/SQLite owner。历史楼层原样保留，下轮起由 AT 接管结算与记忆。`memory` 仅作导入建议；无摘要时可选补建，均需另行确认。外部状态不符合目标 schema 时先处理映射，不静默用默认值覆盖。
4. **D11 确认**：双端显示目标差异、未适配项、摘要建议与分支选择，单独确认资产。提交前复核授权、作品版本与所有新 ID 的唯一性，整批写入、读回成功后再经会话管理切换 `activeSessionId`。失败恢复和附件生命周期由宿主负责。

字段依据：SillyTavern 1.19.0（AGPL-3.0）`public/script.js`、`public/scripts/{authors-note.js,world-info.js,extensions/memory/index.js}`。本库自行实现外部结构辨识、来源隔离与投影，复用本仓库的世界书、角色卡、预设及原生会话校验器。
