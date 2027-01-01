# 显式ST跨进程操作采用原资源见证与分段事务

实现遵循`docs/st-remote-operation-transactions-20261125.md`。仅`remoteOperationTransactions:true`且真实同代固定channel/read能力存在时启用新owner；旧`st-owner/scoped/regex/worldbook`同步实现正文与省略usage保持。Node没有远端同步选择证明，不生成同名assert stub。

## 完整作用域与见证

执行文档binding一直持`instance/generation/document/work/session/branch`。操作scope另传：card必须同work/session；settings必须work/session=null，仍绑定该唯一原文档。账号、许可、文档与branch由私有source同步检查，JSON只是关联字段。

目录沿原account捕获完整settings、card及批准的worldbook/preset资源，原service给opaque revision/targetId。每份capture保原native/witness，ABA、删除恢复、不同source由原account token/CAS拒。browser目录异步读取完整`scoped/regex/worldbook`状态，并与原保存字段对照。目录最终witness同步只核Node拥有的原资源/授权/文档；不声称远端此刻同步未变。

动作交固定browser时传完整`expectedWitness`。固定module先沿原consumer getter验证全部捕获，再执行原Popup/Regex/worldbook/reload。原当笔提交仅一次，经现sourceRequest回Node私有闭包；Node验证目标槽位差额，实际写入从原完整native克隆，mutex内最后同步校原账号/文档/权限/capture/CAS。锁不跨browser RPC。原runtime同代readback和terminal分账applied/committed/unknown；晚到错误不二Save。

## 本增量支持与下一完整目标

先支持：单卡Regex许可、同卡reloadPreview、settings GLOBAL Regex单条开关、settings全局worldbook绑定。它们复用原动作而非新模拟。

后继仍需接：选preset（含受管连接变化批准）、scoped/preset Regex有序card/settings写、worldbook独立entry精确文件见证、preset启用/排序（原未支持）。本增量目录不发布这些目标的可执行能力；不能以global路径代scoped，不能把文件编辑权当世界书绑定许可。原完整sameproc功能未删除。

## 实际组合

新build supplier只对准确累计`st-child.mjs`构造独立source差额：显式mode选择`createStRemoteNativeOperationOwner`，省略仍原owner。原account、writer、service目录、HTTP及错误链保原；不写main/pinned/RC。Node document accessor仅在真实main专用channel已init、完整原能力存在时给remote facade；没有则catalog全false。完整local SOURCE不签实机连接/安装。
# R1 供源与 terminal 修复

`supplyStRemoteOperationTransactions`只在调用者持有的真实完整累计 `Map` 上应用六个 `adoptionTargets`。五模块仅接受准确已准 before、当前 after，或其登记为允许缺省的新增目标；原 `st-child.mjs` 必须全文匹配准确 before/after。先核完全部目标，再返回新 Map；未知异体拒绝且不改输入 Map/对象。before 明文由本域 `remote-approved-before.json` 固定保存，不从调用者动态授予。

显式 `remoteOperationTransactions:true` 的运行结果必须是同 binding/operationId 的 `st-original-operation-terminal@1`、`phase:'terminal'`、布尔 `ok`；无关联的旧 local 值不能作为成功回执。省略新 usage 的旧 candidate 注入值仍按原合同返回，且不进入 captrue。

供件中的继承模块仅用于差额与历史对照，不是可运行固定图；尤其继承 `original-consumer.mjs` 不含累计 Regex prefix。消费者必须保真实累计 consumer 的完整 prefix，只应用六个 adoptionTargets，不整盖全部继承模块。

