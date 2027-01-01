# LW 阶段 B：作品宿主和双端舞台接线契约

`createLwPackageHost02` 管理 `lw-work/v1` 安装、目录、分支、舞台授权与资源。正式 HTTP 路由及两端 UI 由各自的入口接线。旧作品沿用原面板协议，不改变世界存档格式。

## 现场称呼与会话视角（正式 living）

`work.json` 顶层可写 `narrationMode: "limited" | "dramatic"`（默认限知），以及 `scenePerception: {appearance:{b:"灰衣人"},recognition:{a:{b:{alias:"北风"},c:"name"},b:{a:"unknown"}}}`。键是固定人物 ID，认人按观察者→对象单向声明。外观（最多 80 字）和代号（最多 32 字）必须是可公开短称，不能包含底档。作品作者负责称呼语义，`name` 只对该观察者开放。认人表不能写进目录、面板、玩家帧或主笔输入。

外置包用 `bindInstalledAnchors().materialize`；内置包如有声明，改用 `installed-anchors.mjs` 的 `materializeWorkAnchor(source, plan, selection)`，仍用 `mountAnchor` 建档。只把物化后固定演员的外观与双端均保留的关系写入底本，移除接管者；实际投影另按当场位置过滤。无声明的历史底本序列化不变。

可信宿主在 `createLwPackageHostAdapter({lwRules:'living', narrationMode, ...})` 可选传会话选择，续档不传即沿用该开局 SQLite 的选择（同档分叉共享），无覆盖时跟随作品。设置页读 `adapter.getNarrationMode()`，等待 `adapter.setNarrationMode('limited' | 'dramatic' | null)`，`null` 恢复跟随作品。仅在楼间切换；有未完成前景时先恢复，旧楼重写沿用原交接。不要将设置端口开放给作品脚本。经典规则与试写不启用戏剧旁白。

## 阶段 B：主宿主最小挂接清单

1. 认证后的导入入口接收 `application/octet-stream`，`fileName` 仅作显示（`.png` 或 `.rphpack`），不接受客户端路径、Base64 或 JSON 原件。以服务端受控临时文件保存限量原件，调用 `await lwPackages.inspectPackage(stream)`，返回 `{format,packageRevision,bytes,archiveBytes,totalBytes,entries}`。客户端仅回传服务端签发的暂存 ID；确认时服务端重开原件，调用 `await lwPackages.installPackage(stream,{expectedRevision})`，`expectedRevision` 取体检记录。返回 `{workId,title,packageRevision}`，再 `listWorks()` 刷新。相同作品 ID 或目录名碰撞拒绝覆盖。导出 `await lwPackages.exportPackage({workId,output,cover})`，`output` 和 PNG 所需 `cover` 仅由受信文件选择器提供，不能直接透传网页路径。
2. `open / snapshot / fork` 在 v2 作品上返回 `stage: {version:2,hostComposer,packageRevision,collectionsSeq,cycle}`。作用域取 `workId,sessionId,branchId,openingId: snapshot.opening.id,packageRevision: snapshot.stage.packageRevision,cycle: snapshot.stage.cycle`。可信外框用 `await lwPackages.stageProtocol(scope,{device,grants,emit,mayReveal})` 挂载，获得 `{entryUrl,frame,initialEvent,handle,resolveMedia,close}`。`frame` 和 `initialEvent` 是首次握手与公开场景，后续 `emit(event)` 只转发到此挂载的 MessagePort。宿主串行调用 `handle(packet,{openInput,setAudio})`；由可信播放器解析 `resolveMedia(assetId)`。禁将宿主函数、私有工作包或原始运行帧发给作品。更换挂载、分叉、切开局、轮回、关档时丢弃旧端口并停音，重新握手。
3. 在 `rph-0.2-trusted-bootstrap.mjs` 的旧 `/api/lw-ui-lease/` 分支之前调用 `if (await runtimeOwner.lwPackages.handleStageHttp(request,response,{origin,authorize:()=>!auth(request)})) return;`。`origin` 是宿主已验证的服务地址。只读 UI 由独立租约授权，媒体另需外框会话认证。不能让旧 GET-only 分支提前拦下 HEAD。`ui/` 是公开静态资源，`media/` 必须通过目录清单与 `assetId` 访问。
4. 仅受信业务层调用 `commitCollection({...scope,expectedSeq,changes})` 和 `queryCollection({...scope,collection,limit,cursor})`。当前楼由宿主读取。分叉沿用 `fork`，额外可带 `collectionsSeq` 选择同楼的精确切点；缺省取目标楼末次提交，禁止带入未来数据。`stage` 或 `ui.sdkVersion:2` 的入口用独立 HTML 文件，`ui/ui-config.json` 中声明 `hostComposer`。双端按下文协议绑定输入、主题和视口。

### 双端接入样例（尚待主入口注册）

`lwPackages` 指 `createLwPackageHost02` 返回的受信服务。以下函数是进程内端口，不是已经开放的 RPC。先用 `listWorks()` 的 `sdkVersion === 2` 识别作品，再用打开结果确认 `stage`；旧作品仍按 `lwUi.leaseEntryUrl / leaseSrcdocUrl` 渲染。已安装修订存放在 `dataRoot/native/lw-library/<packageRevision>/`；冷启动无法编译的修订不挂载，诊断从 `listPackageIssues()` 读取 `{packageRevision,code}`。直接注册的开发目录使用 `local:<manifest.version>` 作为本地标识，不能用于批准发行修订。

```js
const { workId, sessionId, branchId, opening, stage } = snapshot;
const scope = { workId, sessionId, branchId, openingId: opening.id,
  packageRevision: stage.packageRevision, cycle: stage.cycle };
const mounted = await lwPackages.stageProtocol(scope, { device, grants, emit, mayReveal });
const { entryUrl, frame, initialEvent } = mounted;
```

- 设备与授权表使用 `{input, audio, presentation, narrative, ack}` 布尔值，缺项即拒绝；`grants` 和 `mayReveal(binding,assetId)` 只由宿主提供。再次挂载会注销旧租约。`frame` 是 v2 握手，握手后先交付非空 `initialEvent`，再按序交付 `emit` 收集的事件。冷开时，已授权且有正式正文的初始事件含 `latestNarrative`，不能重播开场或把旧楼当作新提交。`emit` 只传此挂载的可见事件，不回传原始引擎事件。演出不可用时保留宿主阅读与返回入口。
- 跨 HTTP 时仅传 `{entryUrl, frame, initialEvent}`；服务端以认证会话和 `frame.binding.mountId` 保存挂载对象。父窗转交 `lw:request`，受信端通过 `mounted.handle` 请求外框执行输入/音频操作，外框完成后再回 `lw:result`。不得从作品接收任意端口名、方法或媒体路径。`mounted.close()` 用于卸载；会话关闭、分叉、切开局和轮回由宿主自动撤销。`stage` 下不使用旧版 HTML 注入，也不通过旧资源接口读取媒体。
- `docked` 保留固定输入区，`overlay` 用原生浮层，`none` 不常驻；三种均按 `hostCapabilities.input` 判定能否 `input.open()`。外框在舞台视口变化时同步 `--rph-safe-top/right/bottom/left` 与 `--rph-ime-offset`（CSS 长度），跨 iframe 不能依赖 CSS 自动继承。样板消费上下安全区和键盘偏移。视口只扣一次键盘高度。原生 IME、附件、停止、草稿和系统返回始终由外框掌握。
- T2 仅在受信侧按授权集合读写。`changes` 用下方 `put/delete` 格式，返回 `{branchId,turn,seq}`。分叉指定 `collectionsSeq` 时同时携带完整 `scope`。旧挂载/跨世操作返回 `LW_STAGE_STALE`，切点跨楼返回 `COLLECTION_CUT`。状态过期应重读，不能重放旧写入。每个开局与轮回独立，集合库在对应世界 SQLite 路径后追加 `.t2-<cycle>`。同一存档由单一运行宿主管理。
- 真实宿主回归：`node --test tests/desktop-product/lw-nextgen-host.test.mjs`。`browserVisit` 展示隔离帧、主题、用户手势和音频的桥接顺序；测试使用本机外框绑定代替尚未注册的双端传输，不替代正式客户端验收。

## 作品的两种发行方式

`rph-package-container.mjs` 的 `packRphPackage({sourceDir, output, cover?})` 将工程目录打成 `.rphpack`；输出 `.png` 时提供独立 PNG 封面路径。输出须在源目录外且尚不存在。ZIP32 采用 UTF-8 相对文件名、无额外字段/描述符、确定顺序与时间；媒体 STORE，文本可 DEFLATE。`work.json` 是工程入口。`packageRevision` 是完整 ZIP 字节的 SHA-256，不含外层海报，不代表作者签名，也不是未来的运行底本 ID。

PNG 在 IEND 前加入 `rpHD`（最多 64 KiB 的 UTF-8 JSON，`format, packageRevision, archiveBytes, sliceCount`）和连续 `rpBD`（大端 uint32 序号从 0 开始，随后最多 4 MiB 原始载荷）。`readPackageHeader(path)` 只供预检展示，不作授权。`inspectRphPackage(source)` 完整读回校验，`installRphPackage(source, {root, expectedRevision, validate})` 重新核对批准的修订；`source` 是本地文件路径或二进制流。先写受控临时目录，`validate(directory)` 可执行作品编译/静态检查，失败抛错；成功后整体发布至 `root/<packageRevision>`，重复安装拒绝覆盖。外层宿主负责认证、上传暂存、授权和目录权限；不要将客户端提供的路径、预检头或脚本作为宿主参数执行。

宿主须先创建库根，流只能消费一次。上传时保留授权范围内的临时原件，确认后重新开流，`expectedRevision` 取服务端体检记录。`validate` 对临时目录调用 `compileLwWork`、`lintLwWork`，正式挂载时从安装返回的 `directory` 重新打开工程，不能缓存临时路径。安装树只读使用，编辑先另建工作副本。原型采用同卷目录重命名发布，导出使用独占硬链接；不支持硬链接的介质需另选输出目录。

`PACKAGE_LIMITS` 限定单个上传 128 MiB、4096 个文件、总解压量 256 MiB、单文件 96 MiB、单文本 8 MiB、膨胀比 100、封面 16,777,216 像素及 8192 块。`limits` 仅能收紧。PNG 安装期间临时空间至少要考虑上传原件、剥离的 ZIP 与安装树三份同时存在；多请求的磁盘预算与排队由上传端负责。分片 CRC 与载荷摘要不代替可信作者认证或封面解码器验证。

## 独立业务数据

`branch-collections.mjs` 每个已绑定的游玩实例使用一个独立数据库。提交必须携带分支当前序号，同楼允许多次提交；分叉继承精确序号的集合视图。页面游标锁定读取时的序号，翻页期间新写入不改变旧页面。不能把集合内容再塞进 `uiState`。

```js
const store = openBranchCollections(path, { workId, packageRevision, sessionId });
const { seq } = store.commit({ branchId: 'main', turn: 1, expectedSeq: 0,
  changes: [{ collection: 'messages', id: 'm1', op: 'put', value: { text: '晚安' } }] });
store.fork({ from: 'main', branchId: 'alternate', at: seq });
const { items, next } = store.query({ branchId: 'alternate', collection: 'messages', limit: 20 });
store.close();
```

`get({branchId,collection,id,at?})` 读取切点版本；删除用 `op:'delete'`，省略 `value`。分页传回 `cursor: next`，按最近变更倒序读取，`next === null` 时结束。旧序号返回 `COLLECTION_CONFLICT`，刷新后让调用方决定是否重提。频繁覆盖同一条目会增加索引回看成本。阶段 B 在世界分叉之前持久化集合切点意图，以世界库分支是否成功创建决定冷开时完成或撤销集合分叉。

## 舞台与媒体

### 独立时间底本（SDK v2）

锚点没有原作 `ui`。`ui/ui-config.json` 可显式声明 `supportsAnchors: true` 与 `anchorFiles: ["index.html", ...]`（相对 `ui/` 的逐文件公开清单，须包含入口）。不得列入世界数据、秘密、其他时间线配置或按剧情解锁的资源。默认不支持。内置作品也可在受信目录按版本登记同一声明；《末日边缘》4.0.0 使用内置档案仪适配，复制同名包不继承此授权。舞台只借用呈现资源，不把原作模板、初始状态、动作、演员表或世界书合并回底本。

`rph-0.2-lw-package-host.mjs` 的 `ensureAdapter` 在 `restoreAnchor` 及开局一致性检查之后，从 `stage-session.mjs` 导入 `supportsAnchorStage`，统一计算 `const enableStage = !isolateNovelTrial && !!pkg.stage && (!anchorWork || supportsAnchorStage(pkg, anchorWork))`。用同一个 `enableStage` 控制 `startStageTurn` 和 `createStageSession` 两处；保持 `mountAnchor(anchorWork, create)`、原 DB 路径、`listAnchors` 授权及禁止切换开局。缺声明、版本不合或没有明确当地时刻时保留默认面板。严禁直接转发客户端快照的 `anchor.player` 或 `anchorBase`。

获 `presentation` 的锚点挂载在 `lw:frame`、`frame.updated` 与 `panel.read` 收到同一组顶层字段：`anchor:{anchorId,historyId,openingMinuteOfDay}`、`player:{actorId,name}`。外来者 `actorId:null`，开局时刻为当地日内分钟；`time` 仍是引擎时刻，不能把两者相加。`client.getPerspective()` 读取公开摘要，普通开局返回 `null`。身份仅来自服务端物化底本，不接受请求参数覆盖。绑定仍以独立 `sessionId`、分支、修订、挂载为准。锚点不授予切开局、改账、原作媒体目录或整份 `uiState` 读取；集合只承载当前档当前切点的数据。普通开局沿用原契约。

无集合的舞台从初帧和事件取视角；集合面板仍须协商 `panel,collections,presentation,panelWrite,ack`。声明只授权呈现，不授予接管席位。锚点模式只接受当前分支已声明的集合操作和受信配置列出的 `saveUiState` 偏好，不开放原作动作、辅助生成、轮回或音频租约，图片默认关闭。内置档案仪仅适配 `concert/original` 与 `return/inferred-return`；核对开局、时刻和三个已物化的公开身体/物品字段。普通版地图的全剧情位置表不随锚点租约发送。配置、脚本与图片清单仍由作者逐项确认可公开，不自动推断任意作品文件的内容是否涉及剧透。

`sdk-v2-protocol.mjs` 复用 `lw:frame.hostCapabilities` 的能力名称，取设备、授权和挂载状态的交集。宿主只发送公开投影，按挂载和请求顺序交付八类演出事件。`input.open()` 只请求显示宿主编辑器，不发消息。`media-lease-range.mjs` 用挂载绑定和不透明 ID 读取媒体，每次请求重新检查授权；不提供目录枚举。正式宿主仍负责可信挂载、草稿、停止/恢复、全局音频焦点及返回入口。

1. 每次挂载生成 `binding = {workId, packageRevision, sessionId, branchId, mountId}`。调用 `createStageProtocol({binding, hostComposer, hostCapabilities, device, grants, canPlay})`；三个能力表均为逐项布尔值，缺项不授权。`docked / overlay / none` 只决定常驻输入区布局，主动呼出另看 `input` 授权。切档或卸载先 `transition('closed')`、停音、撤销租约并关端口，不能重用旧 `mountId`。
2. 沙盒 `allow-scripts`，不加同源或表单权限。父页仅接受目标 iframe 的 `lw:ready` v2，核对 `source` 和隔离源，单次转交 `protocol.frame()` 与一个 `MessagePort`。子页只接受父窗第一次握手，`window.RPH_LW = createStageClient(port, frame)`。主题使用既有 `{type:'rph:theme-mode',themeMode:'light'|'dark'}`。宿主保留独立系统控件，向舞台提供 `--rph-safe-top`、`--rph-safe-bottom`、`--rph-ime-offset`。
3. 父页向端口按序发送 `protocol.event(input, visibility)`。`turn.started` 后按相同 `requestId` 发送 `turn.phase`（`preparing/writing/saving`）、`narrative.delta`（追加）、`narrative.replaced`（替换预览）、`turn.committed`（最终正文）或 `turn.failed / turn.cancelled`（丢弃预览）。`frame.updated` 仅接受 `presentation`，由宿主传 `visibleActors` 与 `canShow(kind,id,actorId?)`；不能用全量人物档案或媒体清单代替。客户端 `subscribe(fn)` 取得取消订阅函数。
4. 父页串行调用 `await protocol.handle(packet, {openInput, setAudio})` 并回传结果；端口绑定或次序错误应终止挂载。`openInput({signal})` 仅打开宿主编辑器。`setAudio(state,{signal})` 由托管播放器执行，暂停或关闭时遵守中断信号。`audio.update({op,channel,assetId?,value?})` 支持 `play/pause/resume/stop/volume` 与全局 `mute`，四轨为 `bgm/ambient/voice/sfx`。播放由用户手势发起，不要求浏览器自动播放授权。
5. `await createMediaLease({root:directory,binding,assets,isCurrent,mayReveal})` 中 `assets` 是宿主私有的 `{assetId,path,visibility:'public'|'protected'}` 列表；`isCurrent(binding, mediaType, assetId)`、`mayReveal(binding,assetId)` 与 `canPlay(assetId,channel)` 均为同步宿主判定。认证后调用 `await lease.handle(req,res)`，返回 `false` 才继续其它路由。`lease.resolve(assetId)` 无权时返回 `null`，HTTP 未授权资产与未知资产同为 404。单段字节范围支持开放尾与后缀，多段或越界返回 416。`lease.revoke()` 同时中断在读流。不能让通用静态文件路由绕过媒体授权。

### 锚点图片授权（宿主可选）

#### 外置开局：声明不是授权

`lw-work/v1` 可在 `work.json` 顶层声明 `anchorPlan:{format:"lw-anchors/v1",anchors:[...],imageIds?:[...]}`。无声明维持原行为。每项必填 `id,historyId,label,openingId,time,openingMinuteOfDay,premise,summary,locationIds,positions,entryIds,ruleIds,ledgerKeys,external`。`positions` 是人物 ID 到本切片地点 ID 的表，`present` 默认取开局在场名单；`relations` 是有原作依据的有向 ID 对。外来者 `external:{name,identity,memories?}`；`seats:[{id,recognizedBy?,memories?}]` 只列可接管的在场角色。见闻 `{kind:experience|hearsay|judgment,source,text,at}` 不得晚于切点。全包最多 64 个切点与身份组合。按 `work.json` 自含内容逐席位验证，不向公开编译结果输出选择表。图片仅可申请 `cover` 及切片地点同名的公开图片，仍需逐次检查现场。

宿主从 `work-package/index.mjs` 导入下列接口。作品库、授权记录和存档都由宿主管理，客户端不得提供路径、授权或底本。

1. 随发行构建执行 `await exportDossierAnchors({output,cover?})`，仅在临时副本注入原版选择表；将结果的 `approval` 留在可信发行配置，不能从导入包、目录名或客户端取得。日常装包仍用 `installRphPackage`，在 `validate(directory)` 中执行 `validateAnchorPackage(directory)`，失败不发布。禁止同 ID 覆盖现有作品；切外置时先撤下对应内置目录项，保留原库和存档。
2. 安装发布后及冷启动扫描时，用最终目录执行 `const port = await bindInstalledAnchors({directory,packageRevision,approval})`。未声明返回 `null`。普通作者包可使用自己的开局及 `supportsAnchors/anchorFiles`，只有宿主审核过的 `{packageRevision,imageIds}` 能授图；仅发行端签收的 `profile:'dossier-4'` 可复用专用桥和旧集合身份。授权只适用于经复核的标准打包修订；安装树须只读，修改先撤挂、重新审核。禁止把安装时自动算出的包修订直接当作授权。试读隔离模式不绑定此端口。
3. 用 `port.pkg` 覆盖目录条目的路径、舞台与修订，`port.listAnchors()` 供选角；新档 `port.materialize({anchorId,actorId})`，旧锚点档 `port.restore(saved.file)`（不匹配时拒绝挂载，保留原档交原版本打开）。沿用 `mountAnchor`、`createStageSession`、`prepareFork`、认证租约与 `anchorImages:true`；普通档仍走原路径。旧集合仅接受同作品、同会话的原 `local:4.0.0` 绑定，不改写旧库，新建集合及 RPC 使用安装修订。源自本仓 `team-engine/multi-anchor.mjs`、`apocalypse-anchors.mjs` 与作品包流式容器，沿用 AGPL-3.0。

新建外置档在私有 `anchorBase` 顶层绑定 `packageRevision`，不改可见 `anchor` 或裁剪后的 `raw`。无修订的内置旧底本只接受经发行授权且逐字等价的包。使用正式宿主的 `requireFullChronicler:true`，否则冷启不会恢复当前活动分支。安装目录按标准流式打包器复核；非标准重压的 ZIP 需要重新用标准导出器发布并授权。

#### 挂载与图片读取

主宿主在 `rph-0.2-lw-http.mjs` 的 `host.stageProtocol(scope, { device, grants, anchorImages: true, emit })` 显式启用。该开关只来自受信宿主，不增加 HTTP 请求字段，也不从 device、grants 或作品配置透传。未接线仍无图。设备和授权同时具备 `presentation/panel/collections/images`，且受信版本适配表 `anchorStage.imageIds` 有合格资源时，才协商 `images:true`。安装包自报同名、`supportsAnchors`、`anchorFiles` 都不授予媒体访问。

只认清单中 `visibility:public` 的图片，且须是受信表里的 `cover` 或与当前分支公开地点 ID 完全相同的已物化地点。已物化但不在场也拒绝。`image.read({assetId})` 对不可用资源统一返回 `{available:false}`，未获能力为 `STAGE_DENIED`。不传表、不传路径；沿用认证端口整图读取（200），租约也支持 Range（206）。换场后旧地点 URL 不能再取，分支或挂载失效后须重新协商。未修改普通开局及静态文件授权。

### 工坊配置删除

`patchConfig({expectedRevision, patch})` 仅接受对象补丁，遵循 RFC 7396 的成员合并：对象递归，数组整项替换，成员值 `null` 删除键，删除不存在的键无副作用。示例：`{"portraitHotspots":{"characters":{"C02":{"overrides":{"发顶":null}}}}}` 仅撤销该区校准；`overrides:null` 撤销该人所有校准。不会折叠空父对象。合并后检查输入框模式；热区草稿仍可暂存，加载舞台和导出时用 `createPortraitReader` 校验必填字段。修订冲突拒写，配置编辑不改源码。

## 公开立绘与热区（SDK v2）

`ui/ui-config.json` 的可选 `portraitHotspots` 由 `describeStage` 在安装、导出时校验。既有 `portraits` 插画表仍由作品自行解释。作品从 `.host/sdk-v2.mjs` 导入 `createPortraitReader(config.portraitHotspots)`，返回的 `read(characterId)` 只给当前角色的独立副本 `{characterId,assetId,regions}`，未登记返回 `null`。不提供演员枚举、状态写入或动作执行。这里只能放公开构图与文案，不含私有人设。

```json
{"portraitHotspots":{"regions":{"发顶":{"rect":[0.445,0.03,0.11,0.058],"hint":"头发沾了花瓣","actions":["提醒她"]}},"characters":{"C01":{"assetId":"portrait_C01"},"C02":{"assetId":"portrait_C02","overrides":{"发顶":{"rect":[0.42,0.04,0.11,0.06],"actions":["递梳子"]}}}}}}
```

`rect` 为原图左上角起算的 `[x,y,width,height]`，有限数、正面积、不越出单位正方形。热区按已知 ID 浅覆写，矩形或动作数组整项替换；标签只作纯文本。每模板 1–64 区、1–256 人、每区 1–8 个动作。坐标相对完整图像内容盒，不含留白。`assetId` 仅是媒体引用，不是路径或授权。云养在 `media/catalog.json` 的 `assets` 登记对应 `portrait_C01` 等图片后走既有 `images` 与 `image.read`；未登记、未授权使用包内剪影。只向当前手机子页送本人的构图与图片字节，选区只打开确认条，意愿、动作和结果仍由作品负责。

## 雾港来信 · 第十三班渡轮

`fogharbor` 可直接通过工坊导出并安装，不依赖内建列表。`panel.read` 在有 `narrative` 授权且尚无已提交正文时提供 `openingNarrative`（当前公开开场）；之后沿用 `latestNarrative`。`notebook`、`witness`、`places` 分别存玩家自记的手记、证词和地点旁注；`doubt` 是同一事务维护的玩家存疑索引。静态市街图不含案件归属、人物行踪与推理结论。`ui/assets/cover.svg` 可离线栅格化用作 PNG 封面，`ui/assets/harbour.svg` 是舞台横幅，替换后更新配置中的相对路径。外框保留原生输入与退出。

Wave 9A 如需默认上架，在 `desktop-host-adapter.mjs` 的 `BUILTIN_LW_STANDARD_PACKAGES` 追加 `Object.freeze({id:'fogharbor',key:'fogharbor',workJsonPath:resolve(PACKAGES_DIR,'fogharbor/work.json'),uiRootDir:resolve(PACKAGES_DIR,'fogharbor/ui'),defaultPresetId:'lw-balanced'})`，同步核对发行资源清单和固定三部的断言。

## 运行《晚风留声》

在仓库根运行 `node --test tests/cooperative-rp-runtime/lw-nextgen-stage.test.mjs`。测试使用现有开发运行时的 Playwright、sharp 和本机 Edge，临时生成带立绘封面、安装并启动本机测试宿主。`works/prototypes/stage-vn-campus.png` 是本次单文件样包；同名目录是可编辑工程。测试的 `mount` 和 `startParent` 分别展示服务与父页接线，使用真实初始帧、确定性文本演出，不调用模型。

公开资源仅挂 `ui/` 内声明的页面、模块、样式、配置和两张插画；保留 `ui/.host/sdk-v2.mjs` 给宿主映射 SDK，拒绝作者覆盖。Edge 的 JSON 模块还要求 CSP `connect-src` 精确允许此租约下的 `ui-config.json`。只有公开资源允许隔离源读取，不对工作区、媒体或认证接口开放跨域。`data-edit-id` 标记标题、场景、立绘与编排槽；`exact` 仅在场景和演员同时匹配时播放，`anchor` 只陈述条件成立的外部事件。回看仅保留当前挂载最近 100 段演出，正式历史仍由宿主提供。

本批为项目自有 AGPL-3.0 实现；PNG 分片思路参考 ElecKoi contributors 的制卡器 2.1.336（工作室/server.mjs；项目 AGPL-3.0，工具包另标 MIT）。未复制其代码或资产。复用仓库 `compatibility/safe-zip-reader.mjs` 的路径及编码规则；该读取器要求整包驻留，故这里按 ZIP32 和 PNG 格式自写流式处理。

## 旗舰作品的侧栏与舞台（SDK v2）

内置目录与发行包共用 `describeStage`。`floating` / `side` 仍是默认布局，放大时沿用同一 iframe、端口和挂载，不另开存档。父窗在首次握手及尺寸变化时发 `{type:'rph:viewport',vars:{'--rph-safe-top':'4px','--rph-safe-bottom':'8px','--rph-ime-offset':'0px'}}`，左右同理；也接受 `top,right,bottom,left,ime` 非负像素数。主题沿用 `rph:theme-mode`。旧预览器只走 v1，保留读写原字段的能力。

1. 取 `snapshot.stage` 与存档作用域挂载，不取 v1 的 `leaseEntryUrl`。`device` 与可信宿主 `grants` 均需 `panel:true,panelWrite:true,collections:true,presentation:true,ack:true`，未授权不能静默退回本地存储。另按需授予 `narrative`（公开正文）、`images`、`rebirth`、`llmAssist`、`immediateAction`、`opening`（切开局）、`turn`（`commitTurn` / `triggerAction`）与 `ledger`（只允许可见硬字段增量）。`input` 不授权发送；不能直接把作者或设备的请求当作授权。
2. 仅向来源为当前 iframe 且 `origin === 'null'` 的 v2 `lw:ready` 转交 `mounted.frame` 与端口，随后从端口发送 `mounted.initialEvent`。允许包装成 `{type:'lw:frame',frame}` 和 `{type:'lw:event',event}`。透传服务端事件的 `binding,seq` 及回执 `type:'lw:result',binding,id,ok,value/code`；事件缺序重挂，不能自行拼装无绑定回执。

- `ui/ui-config.json` 声明可写 `collections`、跨世复制 `inherit`、可选 `privateNotes` 和允许申请的 `actions`。通过原 `lw:request` 调 `panel.read`、`collections.query({collection,limit,cursor})`、`collections.commit({expectedSeq,changes})`，成功取 `lw:result.value`。面板只读玩家投影和本作品声明的集合；楼层、分支、修订与挂载归服务端。旧序号不自动重放。新世仅从同一开局同一分支上一世拷贝声明集合与主动选定的星标，非选定手记及关联留在原世；分叉继承精确提交切点。玩家私密备忘只走 `pendingReport.playerLoopNotes`，不下发给演员或主持。同一来源的手记数组是完整快照，随面板状态一次提交，替换该来源待交付的旧手记；空数组表示撤回全部选择，不影响其他来源与已结算回执。
- `panel.action({name,payload})` 通过可信外框注入的 `ports.panelAction(name,payload,{signal,binding})` 执行。只允许声明的既有 LW 动作；外框必须核对当前挂载、按原权限确认、调用 `host.action({...scope, actionId:'lw:'+name,payload})`。不得把整个返回帧透传给作品。模型辅助与即时动作须另授 `llmAssist`、`immediateAction`，切开局和轮回由外框确认并重挂。`panel.read` 只投影当前公开正文和玩家字段；收到 `frame.updated` 后重读，场记完成可由外框调用 `mounted.refresh()`。
- 云养声明 `media/catalog.json` 的 `slots` 为可选图片；放入对应文件后重新出包即可。`images:true` 独立于声音权限；`image.read({assetId})` 由可信 `ports.readImage(url,{signal})` 带认证读取当前媒体租约，返回 `Uint8Array`，作品仅收图片字节与媒体类型。HTTP 外框需通过二进制通道还原字节再交端口，不能把类型数组直接 JSON 化。只在租约下允许声明的嵌套页或本地地图资源；不开放同源权限、网络底图和执行字符串。
- 面板单次提交最多 512 项、变更 JSON 最多 1 MiB。外框若有更小的请求上限，须明确拒绝超限提交，不得透明拆分一次原子写。旧字段只在迁入集合成功后清空。`commitTurn` 仅接受 `uiCommit:{uiStatePatch,report}`，不能夹带动作或改账；切开局及轮回收到 `value.remount` 后销毁旧挂载、重取快照。

## 成文拒签和升维工程

作品包适配器在主笔正文进入流式显示或落库前，检查开篇是否把写作请求和内部编排当作了正文。命中返回 `NARRATOR_REASONING_LEAK`，不附带问题原文。沿用 `lwRecovery.id` 和原输入恢复本楼；独立的推理通道不参与判定。

若宿主在适配器之前直接展示传输层累计文本，需从 `narrator-output.mjs` 导入 `narratorPreview`，将主笔的 `onTextProgress` 绑定为 `text => preview.update(narratorPreview(text))`。空串表示暂不展示；拒签由成文阶段处理。

首次编辑旧升维作品时调用 `scaffoldWorkshopProject`。只有逐字段匹配原生成器的单个默认侧栏可以转成 SDK v2 舞台；手写或修改过的模板保留原状并拒绝覆盖。以后用 `openWorkshopProject`。新舞台的 `ui-config.json` 可声明 `readOnlyHud:true`（非锚点、无集合）；需同时授权 `presentation` 和 `panel`，`panel.read` 仅返回公开地点名、账本、在场人物显示字段和可见时钟，不授予集合、动作或写入权。

## 主笔交稿

主角收到的非广播对白不分长短和场段，均可贴本次引用，由程序原位还原。也可拆句、穿插动作和润色，保留立场、承诺、数字和暗号，不代演员发明答复，不替玩家做重大决定。篇幅随场面自然展开。心声与对白分开。

初稿与重写共用交付规则。戏剧视角同一条表态含心声和私语时，私语须完整交付，缺句仍拒签并可从主笔恢复。其余对白只有整段未找到对白依据才静默重请主笔一次，第二稿仍有遗漏也提交有效正文，原话留在当楼演员记录。空稿、截断、撤稿与事实核验沿用原约束。旧恢复单仍可从主笔继续。

主笔历史只在完整八轮块边界早压缩。主笔选模结果的 `contextWindow` 未声明时沿用 24000 输入预算，明确容量按一半分配，宽窗上限 96000，达到预算六成才尝试。沿用原楼数、来源复核与摘要上限。

## 接管席位与重逢

接管人物不在演员池内。向已在场的演员投影 `scenePresence` 时另列 `ref:"player"`，`afterMove` 的 `contactRef` 指向同一席位，不把无台词的抵达者另当新人。实名只取该观察者的锚点认人依据或本分支已知姓名；别称只显示本人所知别称。无依据只发 `identity:"unknown"` 和公开外观，绝不发接管 ID、履历、来路或别人听到的话。
