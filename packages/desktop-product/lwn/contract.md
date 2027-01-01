# LWN 专属宿主 v1

长期游玩沿用受信构造参数 experiment: 'preview'，这个内部标识、存档根和传输接口不随产品展示名变化。开放哪些作品由受信装配决定，客户端不选版。[连续游玩、共同问话和分别重逢](../../cooperative-rp-runtime/lwn/preview.md)。同一请求号允许多次独立计量的 player 和 actor 调用。共同问话若只有部分有效表演，宿主在该次已提交的原号回执附 partialReply: true，不暴露缺答人的私稿，不把缺答记成拒绝或沉默。普通回执省略。

有作品日历的 preview 档，lwn/v1 当前页可附 `lwnScene: { place?: string, clock: { day: number, time: string } }`。这是此档当前支已提交的位置与最近对过的地方时，和本页四键、revision、turnCount 同时更新。day 按作品日序从 0 起，time 为 24 小时制 HH:mm；用开档、实际走时、必经变化或回返点已经确认的钟，不按机器时间或楼数推算。place 只用玩家已抵达地点的显示名，包括后来认识的场所；尚在路上只显示途中，不预告去向。不能确认公开名称时省略 place。没有作者日历时整个字段省略。

开档、重开、切换分支、原号查回、发送和分叉都取当前已提交快照；按旧号查询的不是旧楼现场。未交稿、待核、点停和失败不能提前搬动人或推进时间。跨档、换支或字段缺失就撤下旧值，不能借另一个档的钟或补零。地点时刻不是提交回执、全局事件表或人物行踪；不附日历后台、未见实情、世界编号或人物私记。

受信独立新根 experiment: 'theatre-reunion' 继承 theatre-continue。[分开后由原人物确认赴约](../../cooperative-rp-runtime/lwn/theatre-stage-contract.md#分开后再见让原来那个人自己赴约)。仅邀请离场人物会合时可能增加一次独立判断，沿用同号、正常计量、停止和恢复。客户端和作品不选版，旧档不切换。

受信独立新根 experiment: 'theatre-continue' 继承 theatre-draft。[首次未成立的提议可在原现场续写一次](../../cooperative-rp-runtime/lwn/theatre-contract.md#首次提议未成立时从原现场续写)。两次调用分别计量，共用原支和原请求号；只提交一次。同号查回不再供模，作品、客户端、旧档和默认入口不变。

受信独立新根 experiment: 'theatre-draft' 继承 theatre-landing。[首次交接的伴文不发表](../../cooperative-rp-runtime/lwn/theatre-contract.md#第一次请人接话时前台附带的文字不发表)，玩家只看到当事人的实际回应。沿用原有提交、计量、冷开和分支接口，作品与客户端不能选版，旧档不切换。

受信独立新根 experiment: 'theatre-landing' 继承 theatre-credit。[独自抵达后只在新现场定位交接](../../cooperative-rp-runtime/lwn/theatre-stage-contract.md#独自抵达后同一句话只在新现场定位)，玩家仍发送一次完整原稿。作品包、历史与计量接口不变，不切旧档。

受信独立新根 experiment: 'theatre-credit' 沿用 theatre-return，在[前台区分上一段的表演者](../../cooperative-rp-runtime/lwn/theatre-contract.md#上段是谁演的)。玩家接口、作品包和计量不变，旧档保持原修订。

受信独立新根 experiment: 'theatre-return' 沿用 theatre-parting 的作品包、计量及恢复接口。玩家可以在已有独行路线允许时[直接回到先前到访的临时地点](../../cooperative-rp-runtime/lwn/theatre-revisit-contract.md#独自回访不必为经过的地方另发一轮)。不新增客户端或作品选项，旧档不切换。

受信独立新根 experiment: 'theatre-parting' 让人物在[分别前选定自己接下来的一步](../../cooperative-rp-runtime/lwn/theatre-parting-contract.md)。沿用 theatre-interval 的整包、计量、恢复及玩家接口，普通入口不选版。

受信新根 experiment: 'theatre-interval' 沿用 theatre-revisit 的整包、传输和恢复接口。重逢时，人物可在原有接话中[接续自己的私历](../../cooperative-rp-runtime/lwn/theatre-interval-contract.md)。玩家正文和历史页只收当面表演，不新增客户端字段或独立调用。

受信新根 experiment: 'theatre-revisit' 沿用 theatre-relay 的整包、页面和恢复接口，允许玩家一侧[依据旧经历重访即兴地点](../../cooperative-rp-runtime/lwn/theatre-revisit-contract.md)。引用只在模型与引擎之间使用，作品和客户端不新增字段。

受信新根 experiment: 'theatre-relay' 沿用 theatre-stage，在同一玩家请求中允许[两位人物当面接话](../../cooperative-rp-runtime/lwn/theatre-relay-contract.md)。仍走 player 和 actor，第二次人物调用有自己的 actorId，原号、逐次计量、停止和冷开规则不变。页面只收到完整一楼，不新增作品或玩家输入项。

受信新根 experiment: 'theatre-stage' 在完整作品上启用[同行到场与原址留守](../../cooperative-rp-runtime/lwn/theatre-stage-contract.md)。同一对话内由前台和接话本人完成交接，仍用 player / actor，原号提交、停止、冷开和分支接口不变。客户端与作品不能替用户选版，旧版档案不得接入。普通游玩无须填写位置或同行人。

受信新根 experiment: 'theatre-guest' 启用[陌生人自己接戏](../../cooperative-rp-runtime/lwn/theatre-guest-contract.md)。初遇仍可直接成文，后续同地交棒沿用 player 与 actor 供模及原号计量。人物引用、查询和签收仅留在引擎内，页面和作品不增加字段。

受信构造可在独立数据根选择 experiment: 'theatre-memory'，沿用 Theatre 整包、页面和恢复接口。[玩家回看原文](../../cooperative-rp-runtime/lwn/player-memory-contract.md)只给本支玩家侧，正文与历史页均不展示查询指令。按需查阅后的续写沿用当前提交原号和同一模型选择，实调逐次计量、可停止。首片 Theatre 与本版档案不能互读。

受信构造在独立数据根显式选择 experiment: 'theatre'，沿用校园整包、原生供模、进展、视图、历史与恢复接口。[前台直写与本人交棒](../../cooperative-rp-runtime/lwn/theatre-contract.md)只改变独立新档的创作路径。客户端、作品、存档内容不能选版；旧修订不能混读。页面仍按提交后的完整正文交付。

受信构造在独立数据根选择 experiment: 'play3'，沿用 play 的整包、视图、计量和原号恢复。[玩家动作与实际抵达](../../cooperative-rp-runtime/lwn/play3-contract.md)只改变本次模型的入口选择。与 play、play2 修订分开，作品、进度和客户端不能选版。

受信构造在独立数据根选择 experiment: 'play2'，沿用 play 的作品参数、计量、视图和原号恢复。[共同经历](../../cooperative-rp-runtime/lwn/play2-contract.md)只交给有权读到当时原段的现场，不新增卡片或客户端字段。不同作品修订不能互读。

受信构造在独立数据根选择 experiment: 'play'，沿用 flow6 作品参数及原号恢复。[本人接戏与确认](../../cooperative-rp-runtime/lwn/play-contract.md)按实际阶段逐次计量，每次调用单独监测连续 90 秒无进展，整轮共用取消信号。玩家视图不变，旧档不跨修订。

`runModel` 透传本次调用顶层可选的 `onModelProgress?: () => void`。供模端解析到非空的推理、正文、原生工具名或参数增量时同步无参通知；心跳、空帧、角色和用量不算。回调不进模型请求、查看器、计量或存档。没有进展通知的调用从派发计时。`LWN_MODEL_STALLED` 只表示本地停止等待，不能据此判定外站是否完成或计费；存档仍按本支原号取证，不重投。

受信构造可在独立数据根选择 experiment: 'flow6'，沿用 flow5 的作品参数、计量和原号恢复。[单列旧话与当下问题](../../cooperative-rp-runtime/lwn/flow6-contract.md)只改变人物阅读内容和顺序，玩家视图不变，旧档不跨修订。

受信构造可在独立数据根选择 experiment: 'flow5'，沿用 flow4 的作品参数、计量和原号恢复。仅改变[固定人物读取近期经历的排法](../../cooperative-rp-runtime/lwn/flow5-contract.md)，不改变玩家视图。旧档不跨修订。

受信构造可在独立数据根选择 experiment: 'flow4'。沿用 flow3 的作品参数、本人回看和原号恢复，旧档不跨修订。[原稿确认](../../cooperative-rp-runtime/lwn/flow4-contract.md)沿用 delivery-read 计量和既有调用上限，不增加视图字段。

受信构造可在独立数据根选择 experiment: 'flow3'。沿用 flow2 的作品参数和原号恢复，旧档不跨修订。见[旧话与下文](../../cooperative-rp-runtime/lwn/flow3-contract.md)。本人选择回看时，原生工具结果只回给本人，续答按同一请求的 actor-recall 阶段计量。查阅不新增视图字段，不写入故事或公开回执。

受信构造可用 experiment: 'flow2' 在独立数据根新建作品。沿用 flow1 的作品参数和原号恢复。见[按亲历接续](../../cooperative-rp-runtime/lwn/flow2-contract.md)。抵达后的末次按实际 actor 或 scene 计量，原处人物自己的行动复用 private-opportunity。视图不含离屏经过、私人投递凭据或未公开见闻。

受信构造可在独立数据根显式选择 experiment: 'flow1'。作品、客户端和旧档不选版本。沿用 b28 的作品参数、请求身份和整轮计量；[独立接话和连续行动](../../cooperative-rp-runtime/lwn/flow-contract.md)按新修订恢复。未获公开的个人稿、可选插话的内部状态和领路凭据不新增宿主视图字段。

受信构造显式选择 experiment: 'b28' 并使用独立根。继承 b27，入口可逐句指向引号里的不同问话。普通单人收到[符合条件的无参仿帧](../../cooperative-rp-runtime/lwn/contract.md)时，由本人在原请求内重新表达一次，按 actor-format 单独计量。保留原取消信号与整楼预算，视图不展示仿帧或纠正说明。已交付原号只取回，跨修订不续写。

受信构造显式选择 experiment: 'b27' 并使用独立根。继承 b26，接受[仅给指定固定人物的开场](../../cooperative-rp-runtime/lwn/contract.md)。玩家第 0 楼和作品展示仍只用唯一的 public 开场，人物自己的开场只随本人历史装窗。

首片 [《末日边缘 · 第一声琴响之前》](../../cooperative-rp-runtime/works/packages/apocalypse/lwn-auditorium.json)（lwn-apocalypse-auditorium）取自[原作 4.0.0](../../cooperative-rp-runtime/works/packages/apocalypse/work.json) 的 auditorium-novel-prolog，保留玩家完整开场、两人各八项人物材料及各自与玩家的关系。黄志强只见获准的邻座片段；柳叶叶自己的第 0 楼取 lore.entries 的 opening_stage 原文。原条限大会堂第 0–1 分钟，本片只取开局那一刻，不自动推进演出或预写结果。观众席和台下前排是同一大厅内改编的两个当面范围，可往返，不含上台或进入后台。与宿舍作品分开装配。

受信构造显式选择 experiment: 'b26' 并使用独立根。继承 b25，仅在本地相遇没有同序线索时允许换序查找，不改变玩家回忆和现场见闻的权限。冷开及同号取回仍按原档修订执行。

受信构造显式选择 experiment: 'b25' 并使用独立根。继承 b24 的作品参数和存档边界。符合条件的地点重选仍用同号 player-format，计入常规四调，与原入口共用期限和取消信号；不向界面返回候选、模型草稿或重选原因。重开后同号取回不再调用入口。

受信构造显式选择 experiment: 'b24' 并使用独立根。继承 b23 的双人直交规则，另允许同楼确认同行到已知地址后，由实际收到后句的另一位当地固定人物判读自己的第四调完整自然稿。第五调仅为该人的无工具 delivery-read，沿用同一请求的期限、计量、取消和整楼提交规则；失败不能留下半趟路。冷开和同号取回不重复判读。

受信构造显式选择 experiment: 'b23' 并使用独立根。沿用 b22 的作品参数、冷开和同号取回规则。一次当面交谈已明确问到两人时，无指向的普通动作或续话不再打断双人接力；只按原段的实际签收向本人提供内容。

受信构造显式选择 experiment: 'b22' 并使用独立根，继承 b21 的作品参数。玩家认人线索和现场本次指向号只用于当次生成，不进入宿主视图、计量或回执。既有同号取回、冷开、切支和取消边界不变。

受信构造可显式指定 experiment: 'b21'，使用独立根和作品修订。works 每项可在 openingGrant 同层提供 publicRoutes: [{from, to}]，只授权作品地图已有的单向直连边携伴；未提供时不给已知地点同行权。b19、b20 不消费此字段。作品与游玩请求不能切换实验。

返场决定的 come_back 和 silence 可附带本人私记 experience。仅本人后续返场机会与在场接戏获得最新的 outsideExperience；玩家、现场、其他人、宿主视图和请求回执均不获得私记。沿用当前作品修订、调用次数、预算及整楼提交边界，关档重开和分支继承按本支切点恢复。

默认 p2b2r2 已在同一作品修订内接入固定人物离场和本人返场决定，无需宿主开关。旧档没有实际离场记录时不凭对白补记。公开现场或亲眼见过离场的在场接话人可给一位离场者一次机会。接话人先完成自己的公开回应，离场者只收到本人获准的材料。返场调用的 phase 为 return-opportunity，沿用原计量、取消和整轮调用上限。前台只展示已提交正文，不公开离场索引、候选或本人决定材料。

由公共注册方在受信工作区内创建专属绝对目录 storageRoot 后，调用 host.mjs 的 createLwnHost({workspaceId, storageRoot, works, retainedWorks?, runModel, onUsage?, contextWindow, maxTokens, countTokens?, experiment?})。一个数据根同一时间由一个宿主管理。使用公共 runtimeId cooperative-rp-runtime。宿主只消费准入表，不开放客户端路径，不暗中切换至其他引擎。公共入口注册由调用方完成。

只有受信构造方能用顶层 experiment 选择本宿主的版本。省略或指定 `p2b2r2` 保持默认。`b13`、`b16` 至 `b28` 以及上文列出的各个 `flow` 版本分别创建独立修订的预览档，其他值报 `LWN_EXPERIMENT`。同一实例的编译、生成与回执解析使用同一版本。作品条目和客户端请求不能切换版本；跨修订打开旧档报 LWN_REVISION，不迁移、不重建。预览档沿用原有取消、恢复和同号取回规则。player-format、contact-read 和 return-opportunity 等阶段按原规则计量，进度不含判读材料、工具参数或人物私记。

b18、b19、b20、b21、b22、b23 常规每楼至多四调。仅当玩家直接交给两人依次接话、首人正文已由本人判读、第四调为末人完整自然正文时，允许第五调由末人做一次无工具 delivery-read。按原阶段计量，沿用同一楼的期限、取消和整楼提交规则。失败不另发、不提交半楼。

## b20 重逢见闻

受信构造方显式选择 b20 并另开数据根，可继续使用下述校园片段或没有地点表的作品。本人重逢签收指针与正文同楼提交，随存档冷开和分叉切点恢复。索引不进入宿主视图或进度，私答不使人物公开现身。旧根仍由原修订打开。

## b19 校园片段

显式 b19 在独立数据根中准入同一作品 ID 的 lwn-campus.json，不与宿舍包同时注册。它从 lwn-dorm-next.json 和同目录原创《末日边缘》4.0.0 的 work.json 取材，沿用 dorm-quiet-dusk 第 30 分钟的开场与两名室友。黄志强的 identity、anchorA、desireFearB、boundaryF、voiceV、voiceTic、dailyLoop、secretAgenda 均取自 characters.fixed 中本人的 core；他对玩家和赵有才的两条单向看法取自本人的 tensions.player 和 tensions.npc_赵有才，仅本人可读。

原作的玩家宿舍和燕海大学大会堂在此适配为四号寝室、大会堂门口、观众席三个当面范围。起点和大会堂分别沿用开场 locationId、黄志强的 initialLocationId；门口是本片增设的独立范围。黄志强只在观众席范围内初始可见，不预认已占到座位。原作 routes 的去程公开、回程限本人住处，两程各 10 分钟；本片只采用可达关系，不推进时钟，不开放后台，也不模拟完整游戏。

## 准入与开局

works 项为 {workId, title, source, openingGrant?, writingGuide?, sceneOpening?, publicRoutes?}，按一个 JSON 对象整体加载，创作材料按本仓 cooperative-rp-runtime/lwn/contract.md 以本实例选定的版本编译。只向前台列出作品标识与标题。新建入口按 workId 唯一；不同开场有各自的受信 workId，不从客户端指定路径或另传开场号。

### 作品更新后继续旧档

新建使用 works 中的现行稿。只有受信方能在 preview 构造时另传 retainedWorks 数组，逐件显式保留仍获准运行的完整旧稿。每件都按同一引擎编译，必须有同 workId、同 source.id 的现行稿。同一作品的编译修订不得重复，不能仅靠改标题另列一版。准入不符报 LWN_WORK。作品内的同名字段、存档或玩家参数都不能增添旧稿或切换修订。

列档和打开时先按工作区、作品和档号查目录，再按 sourceRevision 取该作品的准入稿，并与剧情库的作品修订核对。旧档沿用原稿的标题、开场、可读资料和规则；同号取回、找稿、分支、重开和继续提交都不改修订。书架不另列旧稿，新档不能选它。未保留、错修订或两库不符时仅该档报 LWN_REVISION；不迁移、不重建，也不拿当前稿代开。恢复所需旧稿须由可信发行或装配方提供，不能从备份中执行作品代码。

同名、同楼的存档也可能用着不同的稿子。仅在 preview 为该作品同时准入现行稿和旧稿时，listSessions 对两库核对通过的可用行附 `workEdition: 'current' | 'retained'`。前者与现在新开档用的稿子相同，后者沿用一份已保留的旧稿。只有一稿或该行不可用时省略。它只说明当前装配下的对应关系，不是选版参数，也不改变表示本支剧情修订的 revision。

原创宿舍样板位于 cooperative-rp-runtime/works/packages/apocalypse/，作品 ID 为 lwn-apocalypse-dorm。默认和 b13 使用 lwn-dorm.json；b16、b17 和 b18 预览使用 lwn-dorm-next.json，仅增加旭风、赵有才各自对老黄的单向关系，取自同目录 work.json 中两人的 tensions.npc_黄志强。关系按本人权限读取，不补反向关系。公共注册方负责选择整包和隔离数据根；宿主不根据作品、路径或是否包含关系推断版本，不在冷开时回查作者源文件。

hasWork(workId)、listWorks() 和 progress(input) 同步，其余方法可 await。listSessions({runtimeId, workId}) 返回本工作区该作品的档案行数组。open({runtimeId, workId}) 仅在省略 sessionId 时创建新档。带 sessionId 则恢复已存在的活动分支，另给 branchId 可切回该档指定分支。fork({runtimeId, workId, sessionId, branchId, turnNumber}) 在指定已提交楼（0 为开局）分叉并激活，返回新视图。用原 sessionId 和原 branchId 调用 open 切回。未支持的 action、exportSaved 报 PLAY_OPERATION_UNSUPPORTED。

## 范围与显示

目录本身不可读时 listSessions 明确报错。单档异常只影响该行：保留 {sessionId, runtimeId, workId, title, unavailable:true, code}，不猜测活动分支、修订或楼数。code 为 LWN_REVISION（作品修订不符）、PLAY_SCOPE_INVALID（档号或文件无效）或 LWN_SAVE_UNAVAILABLE（单档读取失败）。其他档可正常列举和续玩；打开不可用档仍拒绝，不另建、迁移或删除。

除开局和列举外，提供 runtimeId、workId、sessionId、branchId，必须与活动分支一致。若提供 memoryScope，必须与工作区及以上四项完全一致；错档、错支或错工作区报 PLAY_SCOPE_INVALID。公开视图含上述四项、memoryScope、title、revision、turnCount、messages、generation、actions:[]、surface:null。消息 {id, role, text, turnNumber} 只展示开场（assistant，第 0 楼）和最近 50 个已提交楼的玩家原文（user）及助手正文（assistant）；hasEarlier 标明是否省略更早楼层。这不是完整导出。角色分稿、工具、过程和原始异常不返给前台。

## 回到另一条分支，翻看更早的正文

从当前游玩页取五维范围和修订。公共层核验独立的只读授权后，调用专属宿主的 `readHistory(method, {scope, expectedRevision})`。scope 仅含 `workspaceId、runtimeId、workId、sessionId、branchId`，expectedRevision 是当前分支修订的字符串。这里不传绑定号、开局号或顶层分支号。返回沿用[历史窗口](../play-history.mjs)，openingId 为 null。

- `branchTree` 列出本档各支的来源、分叉楼、末楼、修订、保存时间和活动标记，不带剧情。选定目标支后，另行显式调用 open；读取树本身不切支。
- `historyPage` 只读活动支。可在同一参数对象中传 beforeTurn 或 afterTurn（互斥，不含端点）和 limit（1–100 楼，默认 30），不传游标取最近一页。开场占第 0 楼，整楼升序返回。每条消息仅含 `{messageId, role, text, turnNumber}`，标识与游玩页的 id 一致。只返回开场、玩家已提交的原文和实际展示的正文；沉默楼只有玩家原文。

只读当前已打开的档案。错域、未打开或非活动支报 PLAY_SCOPE_INVALID，旧修订报 REVISION_STALE，正在生成报 TURN_BUSY，分页范围非法报 HISTORY_RANGE_INVALID。读取前和返回前核对同一档、支与修订。关档、切支或重开后由公共层作废原授权，丢弃迟到结果。无活动生成但有中断稿时仍可回看已提交内容；读历史不查改回执，不取中断稿、人物私历或工具记录，不调用模型。

## 提交与恢复

模型服务返回错误（包括已有部分正文后失败）时，只有本次 runModel 抛出的同一故障、未中止且已核实本支原号 failed、未提交，send 才报 MODEL_UPSTREAM_FAILED，不附 saveState。同号查得 terminal/failed 和 requestEvidence.committed=false。按供模端明确的 upstream 标记或标准错误码归类，不匹配正文或错误文案。模型请求返回 HTTP 5xx 时，供模层的错误码 MODEL_HTTP_FAILED 和整数状态码 500–599 必须同时成立；仅有其中一项、请求未发出或客户端参数错误，不能据此断定模型服务故障。此处只决定给玩家的提示，保留原计量和用量未报状态。内容过滤、推理设置不支持、计量落盘错误、取消、停滞各按原规则；保存结果未核清仍报 saveState: 'unknown'，不能当成可重试的服务错误。禁止透出半段正文、服务原错及私有参数。已提交仍取原楼；原号再次提交只读原结果。上游费用另行核对，不能以本地未交楼推定未计费。重新发送由玩家决定。

发送已明确失败，玩家关闭标签页后仍可在原档原支主动取回文字。lwn/v1 视图可附 failedDraft: {requestId, text, turnNumber}，楼号是接受请求时的末楼（含 0）。只认本作品修订、本支最新接受的原号：当前无活动、无未决，末楼与分支修订未变，原号核实为 terminal/failed 且确无已交楼。定向查其他号不附带。登记新请求时同一事务更新每支唯一的原号与末楼、分支修订引用，正文只从原 requests 读取。旧记录无可靠先后顺序，不猜、不回填。

failedDraft 不阻止继续，也不是 interruptedRequest。客户端只按玩家明确操作取回文字，不自动填入、覆盖现稿、提示重发或自动发送。玩家决定再发时用新号，旧号仍只查结果；下一次新请求被接受后旧提示即失效。失败稿不进入模型、历史、列表或分叉。

从该支另开分支时，玩家仍可回原支取稿。分叉本身会提升原支修订，但不改变原支的末楼。仅当分叉前原稿已通过上述核验、本次存储返回的原支修订恰好前进一次、原支末楼未变，且原号、原文与候选引用仍相符，才把这条引用续到原支新修订。分叉点可以早于原支末楼；不向新支复制失败稿。其他修订变化、原本失效的记录或核验不全都不能借此恢复。原支引用续记失败时仍按已成功的分叉返回，不放宽此后读稿的核验条件。

生成期间意外退出后，只有在本档无活动生成、当前分支仍有 pending 且核对真实楼层后仍无提交时，视图才附 interruptedRequest: {requestId, text, turnNumber}，分别为原号、原稿和本支最后已提交楼号（含 0）。原稿不进入剧情、其他分支或档案列表。已提交但目录未同步时取回原结果，不能以 unknown 推断存在中断稿。

玩家确认恢复后，fork 在四键和 turnNumber 外带 interruptedRequestId。同一次同步分叉前复核活动分支、未决原号和当前末楼，失效报 PLAY_SCOPE_INVALID，生成中报 TURN_BUSY。只激活同档的新分支，原支取证保留。客户端从原视图恢复草稿，提示上次调用可能已计费；只有玩家再次确认发送才用新号提交。未带此字段的普通分叉仍可从任意已提交楼继续。

send(input, signal?) 另需 requestId、text。单档同时只允许一个请求，其他请求报 TURN_BUSY。同号同文只查原结果，同号异文报 LWN_REQUEST_CONFLICT。请求号按分支隔离，分叉带走旧剧情但不继承父支回执。模型使用同一 trialBackend；callContext 另带 workspaceId、runtimeId、workId、sessionId、branchId、submitRequestId。已记账调用不重复计量。progress 只返回 null 或 {stage, version, elapsedMs}，不回传生成内容。

snapshot(input) 可附 requestId；cancel(input) 仅按 runId（即 requestId）匹配并取消。提交事实优先于取消和索引状态。requestOutcome 为 {requestId, state:'accepted', runId}、{requestId, state:'unknown'} 或 {requestId, state:'terminal', outcome:'completed'|'failed'}。终态附 requestEvidence.committed。send 首次失败抛脱敏错误，保留引擎错误码；通过 snapshot 查终态。已确认失败的同号不自动重调。未见请求或中断后无法证明结果时只报 unknown，未解决的在途请求阻止该支继续发送。可显式从已确认楼 fork 继续，不清除原支未知状态；真正生成中禁止分叉或切支。closeSession 关闭档案句柄不删档，close 终止在途并释放宿主。

本支原号已查到真实提交，并核对作品修订、原文和来源后，即使目录暂时被另一连接占写（SQLite BUSY），仍按已提交返回原楼，不显示中断稿或允许用该号恢复分叉。目录保留原记录，之后按原号或本支未决记录核对时再补记。新请求必须先登记成功才能生成；目录忙时不等待、不循环重试。读历史不补记。

发送已登记后，若无法核清终态或交付已提交的视图，脱敏错误附 `saveState: 'unknown'`，供客户端保留原号、核对原档。无楼且未决时不能据此宣告失败或重发。确认未提交并已记失败的发送仍报原错误；同号异文、范围错误和登记前拒绝不以未决处理。存档结果由宿主核定，不采信供模异常声明的保存或计费状态。

宿主以本仓 storage-port/sqlite-file.mjs 的 openSqlite 持久化目录与请求身份，在生成前登记；实际楼层由 team-engine/store.mjs 的 createTeamStore 和 LWN 整楼提交，重开用 readTeamSaveSummary 对照作品修订。仅索引中宿主生成的 UUID 决定文件名。存储和运行时沿用仓内 AGPL-3.0 实现，不复制旧宿主的前景或回放流程。
