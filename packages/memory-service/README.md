# memory-service：可选的原生来源续接

完整行为合同见 `../../docs/memory-service-v1.md`。需要 Node 24 的内置 `node:sqlite`；不安装新的数据库平台。模块缺省关闭，不自动扫描或导入任何历史。

## 按缺口选择增强，不把每轮都变成检索任务

先保留原宿主完整摘要、近期对话和已有搜索工具。摘要／近期原文已经足够回答的普通问题，继续原版路径；需要精确引文、追溯出处，或身份与后续事件原文缺失时，再在已获准实例显式使用增强。这里是配置建议，不新增自动路由或开关。

现有真实4,000条逐字比较救回了原句，但多10,090 SDK total tokens／17.681秒；原版摘要本来已保用途与钟座→门房→船棚链。窗9正确未知两路质量相同，增强额外621 tokens／1.027秒。收益落在实际原文回查，不据此要求每轮增强。这是历史对照结果，不代表当前版本的实机表现。

已经选择增强时，普通目录用下文compact navigation；身份／事件桥与长标识融合页用预算一致factory；候选过多回目录而丢已检索线索时，用目录提示后继。质量持平选便宜简单者，质量有提升再计全部称呼、定位、工具后续和回答成本。0.1 的增强路径默认关闭。下节列出四题对照的结果与 0.2 的取舍。

## 0.2：窄触发原话回查，先接来源和控制

新同SDK四题实测双方4/4，旧多模型准备净增9请求／23,748 SDK tokens／49.696秒，没有答案改善；不再推荐把这条路径当缺省增强。0.2使用`v2/index.mjs`的无模型锚点引擎，原摘要／近十轮／工具保持，只有远期原话需要才召回；估计模式明确身份与2048估计／8192完整新增正文bytes／6条24候选／累计主动250ms，不把估计当SDK实账。可参照[引擎离线测试](../../tests/memory-service/v2-engine.test.mjs)核对召回行为；长局效果和实际用量需另用真实游玩记录评估。

RPH 与 ST 来源使用[同库内容回执](./content-receipts.mjs)：显式初始化、完整saved证据与原native可读证明，clear和recall同读口。旧v1 sourceRevision含楼层／出处，不拿它直接当v2 clear水位；内容回执只随真实内容／资格／生命周期变化。旧默认producer参数保持，已有库写事务的账维护成本另列。

原speaker有名字、正文只说“我……”时，[说话者锚点](./v2/anchor-index.mjs)可补原话漏点，理由独立记录，不把名字拼进正文。仅明确完整已知speaker或quoted说话主语使用；裸未知主语、多主语或“关于某人”保原词法，不猜身份，不把话语当已发生状态。三端最终消费者仍持原来源lease／权限，关闭与真实游玩验收不能用索引测试代替。

自研speaker为人物ID时，来源owner可供[同一快照的公开姓名目录](./v2/anchor-index.mjs)，让“唐栀的原话”找到原`heroine-c11`台词。仅接完整、无歧义公开姓名；原speaker／正文／出处不改，目录撤权拒旧prepared，原ID和无目录caller保持。RPH/ST不从卡名猜正文内说话人；公开姓名是本轮检索键，不是历史别称或权限凭证。

## 共享保存核心：采用已准兼容差量保存

`index.mjs` 使用差量 SQL 保存完整当前来源：只撤销被删除／替换的 `active=1` 修订，只重新启用需要恢复的最新同文修订；不变来源不再反复改写。最新修订、A→B→A、完成资格、事务回滚和持久 repair 的原语义保持，旧库非二值 `active` 按原 SQL 行为处理。`stageRepair` 的保留身份查询改用 `Set`，接口、schema 和检索语义不变。

保存实现沿已准 `long-save-compatible-20261122.index.mjs`，search-only优化见下文，后继还包含上述显式内容回执与同库维护；准确19,795 B前像保于 `tests/memory-service/fixtures/long-save-compatible-index-20261123.txt`。直接从 `packages/memory-service/index.mjs` 导入，无 `analysis/` 运行时依赖；三端启用仍由原生绑定显式控制。`databaseFactory` 方法能力不变，自定义SQL转发代理需支持这些实际SELECT和同事务扩展SQL；失败保原Error，扩展初始化失败原子回滚。

历史保存比较与严格 27／28 投影使用 `tests/memory-service/fixtures/long-save-original-index-20261122.mjs` 留存的 19,251 B 原前像，不把升级后的 canonical 当作旧算法。当前完整记忆SOURCE与默认关闭候选消费已通过第167批，见下节；安装和实际开启按后继实例另验，不以历史27／28模块数代当前组合库存。

### 长局检索少搬旧修订、少重复处理原文

`search(scope, options)`的调用与返回值不变。它只在搜索SELECT中使用 `active<>0 AND active<>''`，保原JS真值资格，包括旧库2／-1、小数、非空TEXT及BLOB；history与保存的全修订读取不变。公开原文在一次检索内至多转小写一次，再用于全部query terms；纯标点问题不转换原文。没有跨请求缓存、schema迁移或新模型；原substring／中文双字、score/order/sourceId排序、全文预算和错误保持。

源码、局部验证与性能口径见 `../../analysis/multi-runtime-20261115/coordination-inbox/memory/GENERAL-SEARCH-OPTIMIZATION-0.1-20261123.md`。当时19,949 B搜索后继已获⑦第53批独立ADMIT，相关39项分跑通过；当前内容回执源另有完整供件，不移签这条旧性能数据。旧19,795 B源码准入和27／28账保持其历史版本，不热改已冻结SOURCE或安装包。

## 历史增强的正式源码合流合同

本域兼容合流已经采用并完成独立源码准入，保留原公共接口与默认关闭行为；新历史模式由可信宿主在构造阶段显式选择，不从浏览器请求推断，也不按 callback 是否存在自动切换。现有调用继续旧语义，合法旧 RP 公共 reader、ST leased reader 和 DSH 默认 packet 不增加历史证明前提。

新路径使用完整当前历史、正常完成资格及准确原生来源证明，允许原生摘要／工具和本服务原文块共同存在，不改原生配置或 messages。章节定位、Resurface 和最近尾段由同一准备器消费；最终原文组满足 6 条／5,000 UTF-16 码元及调用方更小预算才保留，放不下就空，不用 overflow 二次删选。所有异步定位完成后，在原保存／授权短队列核最初证明、完整当前来源与授权，再同步进入原发送函数；模型等待不占该队列。

generic anchor 的两个复核 callback、DSH `candidateInterpretation` export／默认 false／true 时仅加说明、RP 原 public binding 的原生记忆互斥、ST legacy leased 用法均保持。只有明确的新 history 装配允许原生记忆并用；其证明缺失或改变时保原错误，不降回旧模式或移除原生能力。

七个必要源码差额、六个历史 overlay 接线及三个新测试已落地，anchor 现有能力全文保持；⑦已独立核八目标字节、零 analysis 运行时代码引用，并串跑局部 10 项、原 Cordis Context 队列／错误 3 项、历史 SOURCE preflight 4 项：17/17 PASS、exit 0、1,441.02 ms，本域正式 `ADMIT`，0 P0／0 P1／0 新 P2。裁决见 `../../analysis/multi-runtime-20261115/coordination-inbox/acceptance/MEMORY-CANONICAL-HISTORY-MERGE-VERDICT-0.1-20261123.md`。当批静态闭包为29个memory模块；当前Resurface已准后继使其增至30，显式采用下述检索桥时31，无缺失相对依赖／analysis运行边。完整源码、恢复与消费者接口见 `../../analysis/multi-runtime-20261115/coordination-inbox/memory/CANONICAL-HISTORY-COMPATIBLE-CLEAN-SOURCE-HANDOFF-0.1-20261123.md`。

历史供源与关闭、取消验证覆盖 31 个共享模块、10 个 ST 模块、64 个 DSH 原生模块和 6 个浏览器资源。该组合不是当前安装清单。采用[按原路径供应的方式](./installation/literal-supply.md)时，同一目标路径须复用原包版本及模块实例，不能另装一份原生模块。

要开启历史增强，消费者仍须明确选择同一模式，提供真实来源、初始凭据、最终读取器和同步发送前的复核。提供源码不会自动启用增强或授予模型访问权。此前的关闭与取消验证只适用于当时的候选版本，不能代替后续版本的实机验证。构建输入与启用条件见[可选记忆的安装说明](./installation/README.md)。复查旧版的严格投影时，只用当时的测试输入，不对升级后的源码重复投影。

## 长局候选：分层找章节，再按原文锚点回查

`chapter-memory-lookup.candidate.mjs` 的 `createChapterMemoryLookup` 复用 caller-owned service、准确 scope、原 `control/reconcileNative` 和可替换的 `locate`。`prepare({messages,query,limit,maxChars})` 返回原请求或单个原文回查块，以及私有 `assertCurrent()`；宿主在原保存／授权短队列中核该见证后立即进入原发送函数。关闭不调用定位器、不读来源。

导航从原 SQLite 当前来源重建分层目录，摘录只用于定位；完整叶章给出的对象锚点沿已有同名回查取齐后来其他章节的记录。`chapter-model-locator.candidate.mjs` 可接现有获准 `callModel`，不新增模型或凭据路线。契约、预算和证据见 `../../analysis/multi-runtime-20261115/memory/product-goal-20261118/three-runtime-candidate-20261120/MEMORY-CHAPTER-LOOKBACK.md`；源码已选入后继组合，实机history-on及修后真实质量仍另验。

### 少重复传scope，不删定位线索

需要保全部目录候选、同时缩短定位请求时，可显式选共同scope编码：

```js
import { createCompactNavigationModelLocator } from './chapter-compact-model-locator.candidate.mjs';

const locate = createCompactNavigationModelLocator({ callModel, maxOutputTokens: 4096 });
// callModel仍是当前宿主获准接口；原preparation、proof及最终Send门不变。
```

目录保页首scope、全部nodeId／摘录／竞争线索，每条摘录ref只传sourceId/revision；chapter沿既有简写factory恢复完整出处。旧 `createCompactChapterModelLocator`只简写chapter、目录仍保原格式。新编码不跳目录层、不减少请求次数或自动确定对象。源码与长度口径见 `../../analysis/multi-runtime-20261115/coordination-inbox/memory/COMPACT-NAVIGATION-ENCODING-0.1-20261123.md`。

已有可选记忆caller的普通目录／章节路径推荐显式使用这个新factory。⑦第54批已准编码源码，第57批已准双模型真实定位成本结果：在同4,000来源和四步路径上，新旧均取同三条完整原文，本轮Harness total分别减少15.53%／22.38%；墙钟一增一减，不承诺提速。原SDK gross和费用缺报null，没有最终Agent回答，默认关闭与完整生产接合条件保持。结果与原账见 `../../analysis/multi-runtime-20261115/memory/product-goal-20261118/three-runtime-candidate-20261120/compact-navigation-real-cost-20261123/REPORT.md`。

### Resurface融合页保留专用解释

使用Resurface多叶章候选时，精简编码选专用factory，以保留原有对象区分及跨章解释：

```js
import { createCompactResurfaceChapterModelLocator } from './resurface-evidence-page.candidate.mjs';

const locate = createCompactResurfaceChapterModelLocator({ callModel, maxOutputTokens: 4096 });
// 传给原locate接口；原Resurface reader、preparation及发送末门继续使用。
```

普通目录／章节沿已准compact编码；融合页额外保原说明：跨章不能当作相邻上下句，RRF／recallHints不证明对象唯一，远章rootSupport不得作anchor或contextRefs。全部items、边界、支持原文和检索线索保持，choice恢复完整ref后仍过原权限门。旧 `createResurfaceChapterModelLocator`及默认请求不切换。

新专用export已获⑦第63批源码／Mock `ADMIT`，独立29/29通过，其中实际内存SQLite、原Resurface reader和共享preparation完成一次Mock定位，完整原文组及未选原稿迟变拒绝保持。第57批真实成本只对应普通路径，Resurface实际模型质量和三端生产消费另验。源码、准确前像和证据见 `../../analysis/multi-runtime-20261115/coordination-inbox/memory/COMPACT-RESURFACE-LOCATOR-0.1-20261123.md`。

采用这份新Resurface源码时，旧factory也需要同目录的已准 `chapter-compact-model-locator.candidate.mjs`静态依赖；不能只替换单文件而沿用旧29模块清单。八个原合流根的当前闭包为30模块，唯一新增为compact，缺相对目标及analysis运行边均0；原plugin两条计算型native依赖仍由原owner供应。

### 原文换了称呼时，用单次检索桥找后续事件

当原问题能找到对象定义，却漏掉别名或用途描述下的后续记录，可在已获准的history装配中显式选择两接头：

```js
import {
  createEvidenceBridgeRecallRoutes,
  createEvidenceBridgeModelLocator,
} from './evidence-bridge-recall.candidate.mjs';

const readMemoryRecallRoutes = createEvidenceBridgeRecallRoutes({
  service, callModel, maxOutputTokens: 4096, restrictSearchToSnapshot: true,
});
const locateMemoryChapter = createEvidenceBridgeModelLocator({
  callModel, maxOutputTokens: 4096,
});
// 交给已有DSH prepared port的同名参数；原caller、初始proof和最终reader继续使用。
```

`service`与`callModel`由当前可信宿主供应，构造factory不建立连接或读取历史。`restrictSearchToSnapshot:true`用于原caller明确以本次完整来源快照收窄索引的装配；被快照表示的ID仍严格核ref／revision／原文，不能隐藏旧修订或跨档命中。

每次新准备先用原问题取得最多6条／1,200 UTF-16码元的完整公开叙事种子；无种子则零新模型。模型只提议最多4个原话中逐字出现的检索称呼，全部校验后才检索。多个称呼合为一条检索信号，不保存别名事实或认定两物相同。定位器保原compact目录，只在章节说明中要求选择被问对象所需的身份／事件原文链；原叶章、context权限、预算和最初来源guard保持。称呼提议有非空种子时增加一次模型请求，定位仍沿现有路径与回退；不用这两factory则旧用法不变。

两个工厂、DSH 接口及原 Agent 的组合曾通过 20 项离线对照。修后真实质量、相对原版的净收益及成本拐点仍未测出，不建议逐轮默认加桥。下一次比较应使用同一存档、问题和模型，保留原版摘要、近期对话和工具。质量持平时选便宜简单的方案；有提升时再判断额外用量和等待是否值得。采用该组合时按[安装说明](./installation/README.md)保留原相对目录和完整的 31 个模块，由宿主提供真实来源。

### 长存档标识挤出融合页时，选择预算一致的传输

两个远距离章节本可同页阅读，但每条原文与检索提示都重复完整scope时，融合页可能超出20,000 UTF-16而退回多轮目录。新显式 `createBudgetedEvidenceBridgeModelLocator({callModel,maxOutputTokens})`同时简写原文、提示和邻居关系中的ref；DSH／RP／ST原preparation自动使用这个locator的 `measureResurfacePage`，按实际传输长度判断原页预算。

```js
import { createBudgetedEvidenceBridgeModelLocator } from './evidence-bridge-recall.candidate.mjs';
const locateMemoryChapter = createBudgetedEvidenceBridgeModelLocator({
  callModel, maxOutputTokens: 4096,
});
// 仍交原prepared port；readMemoryRecallRoutes、来源proof与最终reader不换。
```

不需要身份桥说明时，可选 `createBudgetedCompactResurfaceChapterModelLocator`。若直接构造 `createNativeResurfaceRecallPage`，将同一locator的 `measureResurfacePage`交给其 `measurePage`参数，计数与实际locator成对使用。旧factory没有该成员，原请求与完整JSON预算方式保持。

原文、竞争候选、RRF名次和出处可完整还原，仍最多三章／20,000页；编码后超限及摘要要求目录时继续原回退，hint／rootSupport不获得anchor/context权限。第106批七件已SOURCE／Mock ADMIT；真实token、延迟与答案净收益另测，0.1默认off。

正式DSH caller延迟构造locator时，把`createBudgetedEvidenceBridgeModelLocator`直接交原`createLocator`参数。budgeted factory带不可写、纯同步的同名`measureResurfacePage`元数据，caller透传给外层函数，不提前构造locator。若可信装配另包factory，也须保留该元数据；旧factory和原安装映射不自动切换。这项调整曾通过两项新增离线对照，见[定位器的页面预算元数据](./evidence-bridge-recall.candidate.mjs)与[DSH 调用方的透传逻辑](./dsh-tavern/native-history-caller.mjs)。实际生产消费与真实净收益另核。

### 多候选回目录时，保留已经检索到的原句

融合候选超过三章而按原预算回目录时，显式目录提示factory可保住已找到的身份／后移原句，避免重新只按旧问题词语选章：

```js
import { createDirectoryHintEvidenceBridgeModelLocator } from './evidence-bridge-recall.candidate.mjs';

const locateMemoryChapter = createDirectoryHintEvidenceBridgeModelLocator({
  callModel, maxOutputTokens: 4096,
});
// 与原readMemoryRecallRoutes配对，交已有prepared port；原proof与最终reader不变。
```

原preparation消费locator的纯同步`measureResurfacePage`、`measureDirectoryPage`和`retainDirectoryRecallHints`。DSH native caller需延迟构造时，直接把factory交原`createLocator`参数，保这三个只读元数据，不先调用factory取得计数。

只保同次已验证的完整命中原句／ref／rank，原entries、摘录、摘要和竞争项不删；不新增搜索或模型步骤、不跳目录层。hint仅导航，不可作为anchor/context或塞入rootSupport／最终原文包。完整目录＋提示超过原20,000 UTF-16时提示整包不加，返回原目录；原摘要／向量明确要求目录时不额外检索。

这条[目录提示路径](./evidence-bridge-recall.candidate.mjs)在历史离线对照中保留了身份和后续事件两端的线索。答案质量和成本仍需与原版成对比较；使用这一候选实现不会自动切换旧工厂、默认定位器或安装配置。

## 旧版原生记忆接线（仅开发仓）：跟随原保存和生成闭包

```js
import { openMemoryService } from './index.mjs';
import { createRphMemoryBinding, overlayRphMemoryApp } from './rph.mjs';

// 只在显式启用且公开叙事范围已获准的新实例中执行。
const service = openMemoryService({ path: '/explicit-own-data/memory.sqlite' });
const binding = createRphMemoryBinding({
  enabled: true,
  audience: 'public-narrative',
  service,
  readSavedHistory: scope => readNativeHistory(scope.sessionId),
});
const app = overlayRphMemoryApp(managedNativeApp, { enabled: true });
```

宿主给原生页面安装 `window.__RPH_MEMORY`，包含 `enabled/saved/completed/before` 四成员。三回调参数来自 `overlayRphMemoryApp` 的原生闭包，不接受模型提案；宿主必须保持原来的 view/page/token 校验和范围归属。关闭时沿原生保存队列等待回调完成，再关闭服务。

- `saved({workId,storyScopeId,branchId,history})`：成功落盘后同步已经准入的来源，含编辑和删除。回调快照必须等于实际已保存数据。
- `completed({...scope,history,assistantId,successful:true})`：正常生成且成功保存后首次准入；失败/取消/空正文不调用此入口。
- `before({...scope,history,messages,query,nativeMemoryEnabled,aborted,continuingAssistantId})`：从完整当前历史撤去已删除消息的旧资格，按问题检索，返回原生消息加单个来源块。原生复用assistant ID续写时必须提供该ID，先暂停完成资格；未命中返回原数组。

绑定内部将原生完整当前有效assistant身份作为`retainedAssistantIds`传给核心保存/当前撤权及持久repair；普通删除清当前completion与suspended资格，保来源历史。新ID或已删除后重用的ID需要新的正常完成凭据，不能因普通保存获得资格。`binding.recover({...scope})`重读原生库只补记忆，不再调用模型；`service.retireScope(scope)`用于原生分支/会话确实删除后的完整撤权。

旧版受管适配器已有`managed-memory.mjs`，以显式memory配置、准确scopes及原store读取消费上述binding；统一play候选继续在同一个原setup闭包接saved/completed/before，不从统一消息DTO另建来源。`installRphMemoryOnPage(page,binding)`仍是隔离测试接线，不能与正式adapter安装重复。实际采用和消费者证据见本域`HANDOFF.md`。

## SillyTavern：原事件和传输终态授予完成资格

`sillytavern/index.mjs`提供宿主binding，`sillytavern/browser.mjs`导出`installSillyTavernMemory({enabled,invoke})`。显式安装在原执行文档一次，缺省关闭不改fetch或注册监听。已保存的正常assistant叙事按原索引/send_date/swipe/人物/原文和chat_metadata.integrity核资格；停止、失败、缺终止标记、greeting、工具、未确认swipe不准入。

新专用执行文档保`/script.js`同一模块身份，并保原EventEmitter、Chat Completions请求及成功Chat save观察器时，可复用同一安装器。绕过这些入口的调用必须交准确原生完成/保存接缝，不能用统一play的run状态代替原模型终态。正式接线说明与稳定证据在`analysis/multi-runtime-20261115/memory/sillytavern/ADOPTION.md`。

统一执行的独立增强接头已main2205父独审准入。默认关闭继续`createStUnifiedAdapterCandidate`，显式增强选`unified-memory-entry.candidate.mjs`的`createStUnifiedMemoryAdapterCandidate`，传本实例caller-owned service、`public-narrative`和显式`unifiedPlayEnabled:true`；工厂本身不打开库或启动服务。原生rename/delete撤scope及DB重开packet0已消费，原十二消息保持。main仍负责正式cold loader／配置和数据库生命周期；默认off活实例不热换，正式增强／真实provider／整host与其余管理不由局部源码准入代签。

## dsh-tavern：当前请求投影不改原生历史

`dsh-tavern/index.mjs`导出`createDshMemoryBinding`、`projectSavedSession`与`projectCurrentMemoryRequest`；`plugin.mjs`是Cordis接线。显式绑定完整runtime/work/session/branch和chatId，声明public-narrative及实际发言人。宿主只用同一实例的官方sessions.flush和已保存Chat读取；插件缺省关闭。

binding的`sync/packet/recover/retire/drain`分别接保存、请求前检索、启动恢复、原生删除及在途清理。受控宿主通过`apply(ctx,config,{onBinding})`取得该插件唯一binding，接管理保存/删除和最终关闭；不另开库，也不从Cordis apply返回普通对象。

每step只在llm/stream消息投影中撤本服务旧块并追加当前单块，原surface、事件、工具、reasoning/replay和signal保持。删除后旧不可变完成不自动复活；失败后的持久意图按原生变化顺序撤/授资格。

第三owner已交付官方内存补丁下的合法`synchronizeBodyEdits`／`restoreSurface`与严格catalog回放，旧stock离线拒绝只保留为旧环境证据。记忆完成身份取真实模型追加祖先，不把含旧stop stream的replacement／undo副本算作新生成；精确副本沿实际复制消息追溯，不让被置换新回合冒旧正文来源。已撤权来源不能由副本重新准入。该origin／lineage修件已由main未参与实现父独审2234准入并采用，原三个红oracle与最终28＋1证据见`analysis/multi-runtime-20261115/memory/dsh-tavern/patched-edit-consumption-2200/`。原生管理保存／关闭与正式增强消费继续由第三owner／main接线，不用源码准入签实际旅程。

`dsh-tavern/native-history-caller.mjs`按①移交归位的19,686 B前像全文保持原caller九个导出；当前19,964 B纯计数透传后继保持这些导出及旧调用合同，准确版本见上面的caller交件；import／构造不开库、不登记全局历史caller、不调用定位或模型。原Scope／Chat短队列、准备资格、activity port、显式installation三模块及错误／排空条件保持。新干净consumer直接供应caller与原依赖，不使用历史登记API叠新hook。新增定向测试9/9、exit0，实际原fetch boundary＋Mock transport核验末门与队列释放；caller及外域三接头均已⑦源码／Mock ADMIT，完整生产接合仍需①供应实际PLAYER／activity和同owner初始proof／final reader。供源与接法见 `../../analysis/multi-runtime-20261115/coordination-inbox/memory/DSH-HISTORY-CALLER-CLEAN-SOURCE-HANDOFF-0.1-20261123.md`及上面消费者清单；0.1默认关闭保持。

## 验证入口

```powershell
node --test tests/memory-service/service.test.mjs tests/memory-service/repair.test.mjs
node tests/memory-service/native-rph.mjs
node tests/memory-service/native-rph.mjs --live
```

原生脚本在本域创建自己的材料和数据，端口4560及Mock模型4561；`--live`用4566的既有官方sta1n机制，原生Chat Completions经官方Responses桥，未读取或复制秘密。允许用 `RPH_DEPENDENCY_CACHE` 只复用明确依赖目录（不指向活动C01）。此真实模式需当前授权和充足截止时间，不自动重试。

稳定结果/局限与恢复入口见 `../../analysis/multi-runtime-20261115/memory/HANDOFF.md`。

第三定向回归为`tests/memory-service/dsh-tavern/{adapter,plugin,revocation-repair}.test.mjs`。`saved-native-replay.mjs`读取明确提供的原Session文件、Chat与readOnly SQLite，用官方格式解码/Session及内存SQLite检查当前候选；不发模型、不启Agent、不写原存档。该回放不能代替正常服务关闭重开或统一前台实际消费。

ST统一增强的真实来源事务故障driver为`node tests/memory-service/sillytavern/unified-native-repair.mjs`，使用已安装Playwright/msedge、固定本地ST1.19.0和新synthetic数据；proxy4562/native4563/本地HTTP Mock4565，启动前核空闲，不截图或调用外部模型。它检查原JSONL保存成功但SQL来源失败、失败close保绑定、明确重试、正常关闭重开和后轮消费者完整来源读入及派生正文。本次有效同根分段证据及原失败在`analysis/multi-runtime-20261115/memory/sillytavern/unified-native-repair-2330/HANDOFF.md`，没有为凑单次绿重跑新根全流程；正式消费者与模型叙事效果另验。
