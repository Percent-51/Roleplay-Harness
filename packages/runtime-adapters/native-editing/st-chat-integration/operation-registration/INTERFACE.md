# 原ST scoped操作：同文档注册接点

本件复用已PASS的原`st-browser/commit-owner.mjs`和`original-consumer.mjs`，不修改它们，不扩play六方法/HTTP、不建立新的权限注册库。Node facade只保当前一个原执行文档及当笔提交；scope DTO、URL及JSON不能授票。

## 原Node child输入

`createStAuthenticatedOperationDocument({binding, source, channel, remoteOperationTransactions:true})`须由原samechild bootstrap在原账号权限与当前文档确认之后创建。只有显式mode、channel.contract=`st-original-operations-source-request@1`、真实初始化成功`initialized:true`和逐项capabilities时，`getBrowserOwner({scope,request})`供应`st-remote-operation-document@1`。原省略mode仍返回null，不接现同步controller。新`createStRemoteNativeOperationOwner`只按显式remote分段合同消费该facade。

`binding`为公开关联值：`{instanceId,generation,documentId,scope:{instanceId,runtimeId:'sillytavern',kind:'card',workId,sessionId},branchId}`。branch来自原chat metadata/locator并参加私有当前门，不能只以相同avatar/session判同一分支。操作scope另传；settings精准`kind:'settings',workId:null,sessionId:null`仍关联这份真实document，不把nullscope当当前作品身份。

`source`为原文档/账号owner的Node私有能力，不经JSON：

- `assertCurrent(binding,request?)`：同步核原generation、真实document、work/session/branch与当前认证账号；返回true。
- `assertExclusive(binding)`：同步核原执行文档独占/无换页与冲突操作；返回true。
- `assertAuthorized({binding,request,scope,operation})`：同步原child card/settings/动作权限；返回true。

已准scoped controller在mutex/CAS writer前同步调用`browser.assertScopedActionCurrent/assertRegexCurrent/assertWorldbookBindingCurrent`，不仅核Node账号/存储，还核当代browser完整选择。单向原child IPC或异步browser观察无法提供这些同步门；现`pinnedFixed`仅arm/capture/read/clear，也不能借用。因此本候选不提供同名stub，不缓存ACK当proof，不广告capability。

①已正式采用新增显式`remoteOperationTransactions`分段保证，权威文档为`docs/st-remote-operation-transactions-20261125.md`：catalog异步捕获完整browser数据→动作开始在browser原函数内复核完整witness→Node当笔commit里同步核原身份/权限、原完整资源capture/CAS/writer门→browser同代原readback。Node mutex前不承诺远端browser此刻同步未变；只由当笔browser验证和提交关联封闭操作，晚到变化按applied/committed/unknown分账。原sameproc/省略新usage保现合同。本件当前仍未接完整显式remote controller，原getBrowserOwner为null／能力false，后继完整callee按该已批准合同实施。

## 已批准的固定通道与实际待接点

沿既有sourceRequest关联同真实stock frame的main capability，新增独立固定literal族`stOriginalOperations`，而非任意JS或新webview。固定module URL为`/scripts/native-operations/st-browser/authenticated-document.mjs`。main只能执行预编literal的这些方法：

- `initialize(binding)`：从真实guest preload的专用`roleplayStOriginalOperations`能力取同步identity/exclusive/permission和commit关联口，再初始化原consumer。
- `read({binding,method,input})`：方法仅`readScopedActionState/readRegexContext/readWorldbookBindingState`；结果是捕获数据，不是许可。
- `runTransaction({binding,operationId,method,input})`：方法仅`grantScopedRegex/reloadPreview/setRegexEnabled/setWorldbookEnabled/executePreset`。
- `beginRetire/flush/dispose`：同document关闭；等待已accept事务包括Nodecommit和原reload，不丢迟到回执。

Node注入`channel.readFixed(request)`与`channel.runFixedTransaction(request,{commit})`；后者必须由真实main双向sourceRequest口持有。`commit`是Node函数，**绝不序列化**。browser→main→原child的提交消息只有`{binding,operationId,phase:'commit',method,input}`；method仅当笔已给`saveAndReadBack/commitWorldbookAndReadBack/commitCardAndReadBack/commitPresetAndReadBack`。Node同步重核原门，调用该笔原account/CAS闭包一次；回复原public DTO/committed事实，最后browser给`phase:'terminal'`。取消/换document/revoke由原生命周期撤新/撤票，accepted仍全drain后报原错误；运输失联记unknown，不自动再commit/operate。

`channel.beginRetireFixed/flushFixed/disposeFixed({binding})`分别调用同版固定module对应方法。Node先同步关新，再等自己已accepted的完整原动作和commit排空；之后才关browser新准入→browser flush→dispose，不能在accepted callback尚未交browser时先退其runtime。任何阶段Error保retiring，明确再次retire才继续，不自动retry动作/commit。guest/frame真正销毁仍main原owner，不由facade抢管。

R2当笔runtime调用在channel首次异步前独立登记；调用者`void runtime.method()`也须等待runtime及其晚到commit全部settled，之后才撤当笔关联。callback抛`null/false/undefined`用独立failed标志保原throw。

固定browser终态返回`{contract:'st-original-operation-terminal@1',binding,operationId,phase:'terminal',ok,value?或error:{code,message,committed,applied,unknown}}`。原runtime私有outcome读口在catch捕获，不改冻结Error；Node校精确关联后重建公开Error并把三类事实放私有WeakSet，`isCommittedFailure/isAppliedFailure/isUnknownFailure`供原错误链继续消费。本地原commit抛错保持原对象/cause；context可注入三个相同命名私有classification读口继承原account事实。运输unknown仅由channel的私有`isUnknownFailure(error)`给出，不猜code、HTTP或所有reject；precommit失败不伪commit。browser native/settings/private cause不进terminal JSON，完整native只走原当笔commit闭包。

固定browser模块公开函数不能自授能力；初始化需要专用preload真实私有函数。SOURCE固定通道接口不是初始化证据，因此供件`actualBrowserConnected=false/userCapabilityGranted=false`；缺任一真实owner/channel，catalog不启。main本族部署由原main运输owner完成，未将pinnedFixed当操作能力。旧省略usage/getBrowserOwner缺省保持原入口。

R3当笔Nodecommit拒绝后，晚到browser terminal反射失败优先保同笔私有commit原throw对象/cause，并把terminal的committed/applied/unknown继承到该原对象；不按code/message关联。browser自身reload失败而Nodecommit成功时才重建公开Error。独立callback原throw仍保它自身原值，已acceptedruntime/commit照常全部settled，不二Save。

## 可执行remote controller与原child factory

`supplyStRemoteOperationTransactions({currentBodies})`只对准确累计Map增加本域modules和原child一个显式ownerFactory接点；不改原scoped/regex/worldbook同步源码。`configureStNativeOperationsChild({...originalInputs,remoteOperationTransactions:true,getBrowserOwner})`沿原account、service catalog revision、原writer/HTTP配置执行新owner；不供mode仍选择旧原owner全文。

真实channel的`capabilities`逐项声明原固定browser初始化后的`grantScopedRegex/reloadPreview/setRegexEnabled/worldbookGlobalBinding`。当前remote controller只公告SCOPED许可、同卡preview、settings GLOBAL Regex与全局worldbook绑定。其他preset/单卡及preset Regex/独立worldbook-entry/排序能力留在完整待接列表；旧sameproc相应功能保留。

controller目录捕获settings/card/批准文件的完整原account witness，远端完整状态与保存字段对照。同步service witness只核本地resource/current/auth，不调用async browser stub。动作`input.expectedWitness`按本目标给scoped/regex/worldbook完整捕获；fixed在原函数执行前复核。Node原commit闭包接受准确槽位差额、克隆原full native，原mutex内末核权限/capture/CAS；晚到readback按原terminal事实分账。详`REMOTE-TRANSACTIONS.md`。
