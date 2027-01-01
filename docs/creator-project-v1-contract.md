# 通用制作项目核心 v1

状态：制作24实施合同；只授权静态检查与全内存Mock。C01是复杂样本，不是产品名称或核心分支。独立审查、legacy磁盘回归、真实C01/包/浏览器/模型均另行验收。

## 1. 边界与入口

共用store掌握路径、同步I/O、wx、记录链、checkpoint、owner、unknown/reconcile；共用session掌握队列、迟到、提案生命周期、确认、关闭。静态legacy/document域解释各自header/event/binding/candidate，不得自己写记录或释放owner。核心不import node:fs，不默认磁盘，不读固定agent，不构建/运行作品，不发行confirmedHandle。

```text
createProjectStoreCore({dataRoot, mode, expected?, sessionId, io, domain, writeRecord?})
inspectProjectStoreCore({dataRoot, projectId, io, domain})
createSessionCore({store, domain, sessionId, io, call?, idFactory?})
createCreatorProjectSession({dataRoot, source, profile, io, call?, idFactory?})
openCreatorProjectSession({dataRoot, expected, profile, io, call?, idFactory?})
inspectCreatorDocumentProject({dataRoot, projectId, profile, io})
```

io为同步 `existsSync/lstatSync/mkdirSync/readFileSync/readdirSync/writeFileSync/unlinkSync`；构造时捕获函数及this，返回语义与同名Node同步函数一致。任一方法返回Promise/thenable均以IO_ASYNC_NOT_ALLOWED拒绝，不能视为已完成；已启动的异步副作用不能由核心取消，调用方不得提供异步I/O。read无encoding返回Buffer，readdir支持withFileTypes。Mock不能把任何操作落到真实fs。可选writeRecord只接同步wx实现，Promise不是成功。所有域工件读取走同一只读context；候选写入仅在核心创建的本次attempt下。source归档初始化由核心根据域声明的静态初始工件写入。

store域具备descriptor（contract/codec/createHeader/initialFiles/header验证）、initialize、reduceEvent、visible。session域具备binding.create/validate/equal、parseRequest/requestedEvent/model判定/messages/parseProposal、view/proposedEvent/revise、prepareCandidate/captureCandidate/confirmedEvent、恢复recover及公共extraState。不接受动态模块路径、模型指定domain或执行描述内脚本。

## 2. 编码与身份

metadata为 `JSON.stringify(value,null,2)+"\n"`；document为 `JSON.stringify(document)` UTF-8无尾换行，保留数组/对象顺序和字符串，不重排全文。共同SHA256算法不改变两域codec。

profile为纯JSON描述，固定顶层顺序：
`contract/profileId/sourceFormat/hostProfile/fields/capabilities`。
fields保持声明顺序；每项固定 `fieldId/pointer/type/operations/consumer/impact`；consumer固定 `status/evidence`；capabilities固定 `supported/unsupported`，两个数组均为字符串数组。以该规范metadata字节绑定profileSha256。未知键、重复fieldId/解码后目标路径、非法pointer/consumer/类型/操作直接拒绝，先于创建项目。

变化恰为 `{op:"set-value",fieldId,value}`，按fieldId字典序排列、固定键序、compact JSON数组UTF-8无尾换行；changesDigest与authorChangesDigest均指这同一字节，不是两套摘要。重复fieldId、selection外字段、pending/unsupported消费者、类型不符、容器替换、不存在叶值都拒绝。pointer严格解码~0/~1，数组只接受规范十进制已有下标；不创建、删除或重排节点，禁止原型特殊键。自然语言variableSchema不自动赋予编辑权限。

document binding精确十项：
`projectId/sessionId/requestId/proposalId/baseVersion/baseCandidateSha256/profileSha256/sourceArchiveDigest/changesDigest/digest`。
前四项UUID，baseVersion非负安全整数，其余摘要为64位小写hex。digest对前九项固定键序的metadata字节求SHA；equal覆盖全部十项。旧域保留原七项和原digest内容/pretty尾换行。

## 3. 来源与文件

可信source对象精确包含 `contract/sourceId/document/payload/original/sourceArchiveDigest/inventory/compatibility`。
contract为 `creator-verified-source@1` 或 `creator-mock-source@1`，后者不得冒充真实PNG。payload为完整document的 `{bytes,sha256}`，original为同形身份或Mock的null。身份输入按字段值解释，不要求调用者的属性插入顺序；payload逐字段与实际document字节的bytes/sha256比较，通过后以固定 `{bytes,sha256}` 保存，非null original也按该固定顺序规范化。真实bytes/hash不符仍SOURCE_DRIFT且不创建项目。此规范化仅限来源身份对象，不重排document或未知内容，不放宽record、manifest或候选工件的字节核验。真实来源必须提供original，但原件读取/身份核定及信任由宿主port负责，本核心不重新读取原件，也不从浏览器hash推断。

sourceArchiveDigest沿已有adapter含义：compact JSON `{original: original?.sha256 ?? null, payload: payload.sha256}` 的SHA256；不声称覆盖inventory/profile。inventory与compatibility必须是JSON数据；compatibility固定supported/unsupported字符串数组。额外sourceManifestDigest绑定来源contract/sourceId/original/payload/archive摘要、inventory/profile身份及compatibility。

核心创建：

```text
project.json
source/document.json
source/inventory.json
source/profile.json
source/source-manifest.json
records/00000001.json ...
attempts/<UUID>/candidate/document.json
attempts/<UUID>/candidate/author-changes.json
attempts/<UUID>/preview/preview.json
attempts/<UUID>/candidate/candidate-manifest.json
owners/<sessionId>.json
owner.lock
```

原PNG由可信上游归档，不在本核心重新解析/下载；sourceManifest保存其身份，source/document等是本项目可回读的快照。header绑定source/sourceManifest/profile身份；每次完整链读取均核字节，不只核当前候选。未知字段、UI/schema/正则源码、资源引用不执行、不删、不修。

candidate manifest精确绑定sourceArchiveDigest/sourceManifestDigest/profileSha256、binding、父candidate、document/author-changes/preview三项完整path/bytes/hash；不包含自身hash。confirmed.files在三项外另含manifest自身，固定顺序、无多缺漂移。重放从父document应用允许changes重算candidate/preview/manifest并逐字节比较。候选不能提供“自洽hash”绕过权限。

## 4. 会话行为

`propose({mode,authorInput,targetSelection,changes?})`：preserve selection/changes均空；author必须给changes；model禁止给changes且必须显式call。preserve/author不要求call。requested保存原作者文本、mode、冻结selection；首次proposed标phase=initial，修订标phase=revision，二者不靠origin猜测。

`revise(binding,changes)`、`reject(binding,reason)`、`confirm(binding)`、`reconcile()`、`close()`、`getState()`共用编排。model只接选中字段及分层作者记录，返回恰为changes的JSON文本，无fs/commit能力。迟到回复不写回；原模型Error对象及cause原样抛出。作者修订生成新digest，旧binding失效；拒绝不改变candidate/version。

confirm建独立attempt、写候选/预览、回读工件/父链，再写confirmed。version数字仅表示项目确认次数；无修改也递增一次。重复同binding为already_committed且零新写。B负责作品版本/准入，E负责私有根/opaque handles，runtime负责实例，不在这里实现registry/自动迁档。

record连续、previousSha256、header精确校验统一在store。打开必须提供当前完整五字段checkpoint：projectId/sequence/headSha256/version/candidateSha256；inspect不取锁。document入口在任何项目写入前验证idFactory生成的sessionId为UUID。owner排他、不抢锁，正常close归档原owner字节后释放，失败保原错，不假成功。

锁后首次校验失败时仅尝试一次原owner清理。清理成功，仍抛同一个原首错对象；清理又失败，以现有CreatorSessionError返回code=`PROJECT_STARTUP_CLEANUP_FAILED`、固定message=`project startup failed and owner cleanup did not complete`，cause与startupError引用同一首错，cleanupError引用原清理错，ownerReleaseStatus=`unknown`。不修改原Error，冻结Error也必须保留身份。unlink可能执行后才抛错，因此不得报告retained或released，不自动重试、删锁、重获owner或修现场。两个原Error属于私有诊断，公共边界只可使用固定安全code/message，不得透传路径/原message/诊断对象。这是制作25对旧store继承双错路径的明确兼容例外，不是制作24引入回归；正常及单错code/身份保持不变。

write前/后或回读失败进入unknown；新写和close成功受阻，reconcile核实际预期记录/全链，只返committed/not_committed/no_uncertainty或原恢复错误，绝不自动重发。requested unknown核对后不自动call；committed proposed按域重建；未提交修订/拒绝/确认保先前提案；已提交拒绝/确认清提案。no_uncertainty不改pending。

SAVE_FAILED保存stage、cause、residualFiles/错误及commitStatus，unknown不被包装成已知未提交。RECOVERY_UNRESOLVED保cause/writeError。同内存映射正常close→新session重开不等于跨进程持久化；崩溃owner接管未实现。

## 5. legacy与公共投影

除第4节制作25明确裁决的启动双错兼容例外外，旧SOURCE/INITIAL、a-only、五工件、所有exports、同一CreatorSessionError构造器/name/code/message/cause、原Error对象/顺序、原call必传、agent消息、pretty编码、恢复/关闭分支保持。legacy显式适配真实node:fs与旧draft/preview能力；本卡不运行其磁盘/child测试，不声称完整动态回归或最终Promote。

document公共投影仅项目/source/profile身份、checkpoint、candidate摘要、分层作者记录、registry及unsupported摘要、状态/安全lastFailure/uncertainty；不输出完整document/HTML、私有路径、owner字节或rawReply。可信调用方仍接原始Error诊断。pending历史inspect显示inactive，活动session按完整binding恢复pending。

## 6. 验收范围

三新测试以真正core和内联内存io覆盖M01–M17/D69五组oracle。第一输入为中性多slot/UI/schema/未知扩展；第二为travellers/无UI/不同声明字段，只更换source/profile。两输入走同一入口，不改核心或复制包。C01 fixture的真实p_name保持pending，不能拿合成consumer证据解锁。

全I/O内存、0/1明确call计数、篡改/权限/类型/selection/旧binding、各事件写前/写后/回读unknown、owner/close/重开、原Error身份分别断言。真实PNG导入、原UI消费、HTTP/包/runtime/SQLite/浏览器/真实模型、legacy三套磁盘回归均未获本卡执行许可。
