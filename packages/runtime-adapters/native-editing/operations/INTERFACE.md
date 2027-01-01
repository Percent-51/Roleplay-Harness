# 合装接口：一个Host，两类原生owner，独立catalog

## 主shell组合

```js
const host = createNativeOperationsHost({
  editingHost,                         // 已准真实字段Host，不改旧read/save
  owners: { rph: rphOperationOwner },
  operationEditors: { sillytavern: stAuthenticatedOperationProvider },
  assertAuthorized({request,scope,action,phase,operationId}) { /* 原连接/work owner */ },
  resolvePrincipal(request,scope) { /* 原认证owner稳定opaque object，不取HTTP自报 */ },
  assertFailureResolved({request,operationId,scope,action,error,owner,editor}) {
    /* 可省略；明确清退时由真实Node owner同步核证该笔原失败已终结 */
  },
});
```

原`installNativeEditingHost(ctx,{enabled:true,service:host})`继续挂原DSH webServer/connection，并消费构建期累计后的同target `host/http.mjs`。同POST四种严格信封；旧boot与编辑DTO unchanged。操作remote独立`createNativeOperationsRemote({instanceId,editingRemote,fetchImpl})`复用③已有editingRemote，不把Node包进UI。Node host新`beginRetire/flush/retire`与accepted operations整体排空后才撤receiver。

## ST同child Node初始化

`configureStNativeOperationsChild(configuration)`在原child真实authority完成配置后执行一次，实际输入：

- `editingAuthority`：同child当前原account锁/CAS owner；`instanceId/generation`真实同代。
- `assertAuthorized({request,scope,operation,resource?,phase})`：原认证账号、准确卡/设置/批准文件范围；worldbook与preset目录不是DTO授予。
- `originalHandlers.{settings,worldbook,preset}`：本供件固定生成的 `originalOperationSettingsSave/originalOperationWorldbookEdit/originalOperationPresetSave`。
- `readWorldInfoFile`：该原worldinfo endpoint导出函数。
- `getEditorForRequest(request)`：同child原字段reader/service，保本次真实request与CAS。
- `readApprovedResources(request,scope)`→`{worldbookNames:[准确文件stem],presets:[{apiId,name}]}`；可信owner列表，不HTTP枚举或造grant。
- `getBrowserOwner({scope,request})`→实际registered browser owner或null。

生成editing-router仅追加`/readOperations`与`/operate`。父主shell的ST provider仍经当前NativeApi cookie/CSRF；Root不调用child URL。stock world/preset原routes接同account资源观察，settings沿原累积authority，不新增锁；旧缺省配置handler全文行为保。

child首次异步前申请私有accepted drain lease；beginRetire同步关account外部新routes，已accepted callback晚到commit仍在同lease权限/CAS核内排空。没有新自动Save或retry。

## 失败账只由可信终态证明明确清退

Host的`readRecovery()`只提供操作identity/scope/action，原Error留Node。失败后state保持retiring；`resolveFailure({request,operationId})`必须在pending为零时沿原request权限重新核证，并消费同步`assertFailureResolved(...)===true`。省略该proof接口或核证不成立时继续拒绝清退，不默认恢复、不二执行操作。

ST child另保自己的原Error账与account资源账。私有`readRecovery()`返回原Error引用；`acknowledgeFailure(error,assertResolved)`只在关闭新准入、pending为零且真实同步proof成立时，先用account的只读`hasFailure(error)`确认该笔是否在资源账，再明确清除该笔双账。下一次显式`retire()`才完成正常清退，已成功writer不重跑。上述接口不进入HTTP/DTO或browser；不能用客户端的“已处理”值、错误文案或code代替终态证明。

## 真正browser registrar仍需原执行文档owner供应

本功能增量没有创建页面或真实IPC；下列接口不能用测试参数授产品资格：

```js
createStBrowserOperationOwner({
  initialize: initializeStOriginalOperationBrowser, // 固定真实browser imports
  trusted: {
    assertCurrent(scope), assertExclusive(scope), assertAuthorized(scope,operation),
    readApprovedScopedGrant(scope), // 可省略则走原可见Popup
  },
});
```

owner `withCommitOwner({scope,operationId,saveAndReadBack,commitWorldbookAndReadBack},callback)`只在同笔内部绑定提交闭包，expectedRevision/private capture在Node留存；browser只交原完整settings或准确book payload。实际跨进程registrar必须由原native文档owner核`generation/documentId/currentView`，将每笔固定操作和公开payload往返到同child可信callback；不得JSON函数transport、任意executeJS、HTTP铸lease、把Node同process测试签为已连IPC。缺此owner时ST动态operation capabilityfalse；现有原native入口保留。

## RPH同Store与当前固定变体

`createRphNativeOperationOwner({store,instanceId,assertAuthorized,editor,browser?})`保原NativeStore authority。`browser`是准确固定源 `window.__RPH_MANAGED.nativeOperations.initialize({instanceId,generation,assertCurrent,reloadPreview?})`返回私有accessor的trusted Node包装；不授HTTP函数/用户卡代码能力。

正常启用/排序/资源保存无live accessor时仍能commit，但明确`applied:false/requiresReopen:true`；“自动生图”特殊条目必须原callback，未接其browser门不开放该目标；reload也保false。本供件所有8个R3 app变体准确累计，原v2/编辑/author/dispatcher保，FIXED-SOURCE库存byte同步；原CC-BY-NC-4.0保持。

## 当前交付范围

首冻结237源增量已有ST真实原PresetManager/CAS保存、独立世界书CAS/event、RPH多启用/排序/资源持久化与原callback生成、Host信封/remote失败分层。该历史供件中的ST `setRegexEnabled=false`保持不变。新Regex完整增量新增GLOBAL、已允许SCOPED、当前已允许PRESET的实际原存储/原显示函数；真实browser registrar未接时仍按当前能力false，不默认授任何卡或preset。产品browser登记、真实统一UI、正常save/cold属下一消费者实机里程碑。

### Regex同child与原browser接口

`createStNativeOperationsChild`新增可选`readCharacterData`和`originalHandlers.card`，必须来自同版累计characters模块原`readCharacterData/writeCharacterData`。未供两函数时account的`supportsResource('card')`为false，原settings/世界书/preset caller保持；不因新browser函数存在引入旧caller的新前提。

`readRegexContext(scope)`是私有可信文档读取，返回`{pluginEnabled,character:{avatar,group,sessionId,allowed},preset:{apiId,name,allowed,settingsPath},scripts:{0,1,2}}`。`assertRegexCurrent({scope,descriptor})`同步核准确文档/许可/当前preset，不把正常postcommit脚本差额判为旧witness。Node逐资源capture和CAS不出HTTP；catalog只公开安全targetId与stored/effective状态。

公开catalog只列原许可已成立的可操作Regex条目，未许可SCOPED/PRESET不进targets；GLOBAL存在时setRegexEnabled仍可true。插件关闭只影响effectiveEnabled，不把合法目标当未许可，UI不新增grant猜测。原私有allowed门和名单/列表witness持续核，旧catalog在许可撤销后拒绝。

本笔`withCommitOwner`扩展`commitCardAndReadBack({scope,target,native})`和`commitPresetAndReadBack({scope,target,settingsNative,presetNative})`，原`saveAndReadBack/commitWorldbookAndReadBack`保持。GLOBAL原settings保存；SCOPED只当前已许可卡及原PNG writer；PRESET只当前已许可preset，Node`commitCapturedResourcesInOrder(request,{scope,resources:[{scope,capture,native},...]})`首IO前核全部witness、settings→preset原双写，第二失败保首真实commit，不回滚或自动重试。

原engine、writeExtensionField、PresetManager存储分支及loadRegexScripts/reloadCurrentChat实际消费。显式Regex操作期间不补原缺ID、不在CHAT_CHANGED追发新的许可Popup；原操作外默认Popup/补ID/旧fetch仍原行为。只有SCOPED拒group；GLOBAL/PRESET保原settings用法。原单卡grant作为独立操作仍走原可见确认，取消零写，不与单条disabled混用。

### 单卡许可与预览的同期见证

`grantScopedRegex`绑定准确work/session/group与原完整`character_allowed_regex`名单。Node在catalog读取原settings及准确卡capture；browser的`readScopedActionState(scope)`与Node名单完整一致后才开放此操作。该私有读口返回`{avatar,sessionId,group,allowed,allowlist}`，不进入公开DTO；stock consumer从真实getContext及isScopedScriptsAllowed取得，不由JSON confirmed授票。

确认等待前后、写入前及reload后都复核原同session身份；仅原allowScopedScripts/disallowScopedScripts改变准确avatar。原CAS writer使用Node完整settings capture，只合并该名单槽位，保秘密/未知/缺省字段；mutex内writer前再次同步核双权限、准确卡及文档。原可见Popup取消零写；原名单已是请求状态为no-op，不再保存。reloadPreview只读同文档，原reloadCurrentChat与原SimpleMutex不变。commit/reload失败保原Error及已应用/已提交事实，不能自动二Save或把新会话内容重载成旧scope成功。

后继构建接口`regex-supplier.mjs`的`supplyStRegexOperations({baseSnapshot,rphSnapshot?,originalSources,parse,...})`，`baseSnapshot`取首准确冻结完整供件，`originalSources`为同版`{engine,index,extensions,presetManager}`，`rphSnapshot`选明确最新累计图。返回完整targets/body/inventory/sourceDeltas，不重执行首projector，不安装或启动服务。

### 四动作协议支持只由同实例安装owner配置

真实支持位置为本完整供树的`product/packages/runtime-adapters/native-editing/host/install.mjs`挂原主shell webServer/connection，并调用同target已累计的`host/http.mjs`四动作handler。该实例安装owner完成此同版认证receiver后，才向主shell可信配置提供`nativeOperationsEnabled:true`，③映射为`createConfiguredNativeEditingOptions({boot,fetchImpl,operationCatalogEnabled:true})`。供件`protocolSupport`列出准确targets/接口，未安装样例不自称true已生效。

旧boot仍只有`endpoint/instanceId/capabilities`，不加operations字段。缺省false零catalog探测，权限由实际同scope catalog逐项核；同receiver代际退休时支持配置与remote一起退。不写③remote，不用renderer/卡DTO猜协议支持或许可。

构建方使用`build-from-snapshots.mjs`，传完整已准factory/RPH/ST snapshots及ST准确1.19.0 stock全文；只从这些body生成，不canonical散抓。后继同target源码选择由①累计owner裁定，样例不是现R8安装图。

### 较新RPH累计Map不得被本样例覆盖

本冻结样例使用原RPH R3输入；较新的branch保护图位于`.local/branch-checkpoint-storage-v2-consumer-20261125/supply-r2/SUPPLY.json`。累计owner可选其准确当前source Map作为下一构建输入，在该Map上重生成本操作差额，不用本样例历史完整app/entry覆盖branch差额。这里不要求重跑R3成熟矩阵或重新安装。

新branch供件的形状是`moduleSources + assets + fixedFiles + entry + fixedManifest`，没有顶层`entrySource`。新recipe已直接从唯一准确entry行取完整source；若显式提供entrySource则必须全文相等。六assets显式保入累计Map，fixed manifest沿原body/bytes更新，不因缺字段退回历史R3或丢原资源。最终source优先级由①累计owner统一选择，本域真实branch84/6/70输入构建保完整entry/assets/branch变体，原70成熟矩阵不重复。

### RPH同文档已保存预览

`rph/preview.mjs:createRphCommittedPreviewReader({store,instanceId,assertAuthorized})`及operation owner的私有`readCommittedCard(scope)`返回`{snapshot,assertCurrent}`。真实source registrar在原请求/文档授权内调用，核store witness后只把`rph-committed-card-preview@1`公开字段snapshot交固定initializer的`readCommittedCard`回调。回调不是HTTP函数，不让用户卡或DTO选择store/权限/版本。

`supplyRphOperationPreviewAppSource({source})`在调用者当前完整operation app上按唯一锚累计；不覆盖旧完整app/entry。initializer实际创建原setup的已保存字段采用、原资源组合、cache清理、Vue ref失效与nextTick闭包。原HTML/iframe渲染串保持，不重跑游戏画布；这种延后更新准确返回`requiresReopen:true`。详情见`rph/PREVIEW.md`。

省略新reader保原外部`reloadPreview?`调用合同与原能力门；实际同代registrar未接时不授产品capability。本增量只供新的固定源、同Store producer及必要source seam，安装/UI/cold另验。
