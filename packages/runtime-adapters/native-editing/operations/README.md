# 原生操作由真实 owner执行，回执分别记录应用与提交

本域实现已采用的`native-operation-catalog@1`与`native-operation@1`。旧`native-editing@1` read/save、五字段DTO和三个false能力保持；新Host组合通过同一`POST /api/native-editing`增量提供`readOperations/operate`，旧请求委托原Host与receiver。

## 私有owner与公开catalog

`createNativeOperationService({owner})`消费：

- `owner.captureOperations(scope)`返回`{witness,operations,targets,context?}`；witness的`assertCurrent()`同步核原资源资格，targets保私有key与安全label/kind，context留Node。完整资源scope由真实owner核，不从DTO授权限。
- `owner.operate({scope,operationId,operation,targets,capture,assertCurrent})`调用准确原native动作并返回`{committed,applied,requiresReopen,current}`；current是原`native-editing@1`读回DTO。
- `isCommittedFailure/isAppliedFailure/isUnknownFailure`从私有outcome读取事实，不依赖修改Error。

服务给每个catalog opaque revision和targetId，引用该次原witness，不用settings revision替世界书文件；操作时再同步核witness，原写事务内必须再次核。公开不含source/path/key/完整native或preset连接内容。目标不由客户端任意path选择。

## 操作集和原生差异

ST预设走真实`PresetManager.selectPreset`及原扩展事件，不写名字冒切换；显式操作保存上下文仅收编本操作debounced save，再由samechild原account/CAS writer提交一次。独立worldbook在同account资源域捕获witness并观测原writer提交；原stock未配置用法保留。连接/secret副作用必须apply前核已批准受管合同，BEFORE失败而finally已应用记录applied但不伪committed。

RPH预设是原顺序多启用，提供`setPresetEnabled/setPresetOrder`。普通资源只改准确当前scope条目；自动生图等原特殊目标仍走原功能gate。卡grant须原可见确认或真实已批准本卡授权，同时具有settings写资格；单条regex开关不开放单卡执行或全局插件。

没有准确文档/原函数或权限时对应能力false，不fallback。已保存但尚未刷新active文档返回`applied:false/requiresReopen:true`。`reloadPreview`只准确同文档原reload，不生成或重Send。

## 生命周期与失败

Host首次异步前登记操作，beginRetire同步关闭新准入，flush等待全部accepted操作后抛原首Error；失败保retiring与完整账，明确恢复可以重新清退但不重Save。committed/applied/unknown独立经私有WeakSet记录并安全序列化；冻结Error仍原对象。运输丢回执unknown，不自动重投、回滚或另库保存。

明确故障清退需真实Node owner同步终态proof：Host通过`assertFailureResolved`及`resolveFailure`核本笔identity/原request权限，ST child通过`acknowledgeFailure`清该笔child/account双账，再明确重试retire。proof可省略；省略或不成立时错误与retiring继续保留，不能宣布自动恢复。完整接口见`INTERFACE.md`。

构建supplier只返回完整target/body/inventory和固定source增量，不原位修改旧17+14、vendor、prepared、R8、canonical或现役页。ST/RPH真browser能力最终由可信同代owner接入；测试不授产品grant。

## ST Regex后继保存完整资源，不授新票

`regex-supplier.mjs`在首冻结完整操作供件上新增GLOBAL、已允许SCOPED、当前已允许PRESET准确disabled操作。GLOBAL沿原settings；SCOPED沿原PNG writer/card CAS；PRESET先核全部资源再settings→preset双写，第二失败保首commit。原loadRegexScripts与reloadCurrentChat采用真实函数；显式操作期间不补ID、不追发许可Popup，旧缺省用法保留。插件门、单条开关、scope许可三层分开。

完整接口见`ST-REGEX-CONTRACT.md`与`INTERFACE.md`。较新RPH branch完整Map/六assets/固定树可明确传入新supplier，entry从唯一准确source行提取，不能历史全文覆盖后继branch delta。
