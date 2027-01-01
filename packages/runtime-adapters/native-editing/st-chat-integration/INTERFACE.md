# ST 同 child fixed source 与私有接线

`supplyStTrustedChatChildSource` 是纯构建期 supplier。输入是整件 `st-trusted-chat-source@1` r2 六 target／十九发行 file、完整 native editing supply、准确原 1.19.0 vendorRoot 和当前冻结 ManagedService 正文。输出 `targets` 供产品 Node 图、`files` 供 ST 静态发行 overlay。不要用旧 fourteen file 覆盖后继 nineteen。生成源已含原 AGPL LICENSE；生成/解析不会启动进程或读用户数据。

## 实际 factory

```js
createStTrustedChatServiceFactory({
  binding, // 原 validateStNativeEditingBinding 的完整同代批准对象
  ManagedService, // 本 supplier 生成的同版类，不能拿旧类静默忽略新接点
  trustedChat: {readPreparedSource, assertPreparedCurrent},
  spawnImpl, // 可选，仅测试或原 process owner
})
```

factory 仍由原 ST adapter 的 `serviceFactory` 消费。只有显式 `trustedChat` 会给原三个 stdio 加第四个 IPC slot、advanced serialization、公开 binding env；原原始 env/options 保留。省略新 usage 完全回原 editing factory；省略 editing binding 则旧 ManagedService 仍可正常构造。

## prepared 来源必须是真实 parent owner

`readPreparedSource(originalProxyRequest, {url, plan})` 可异步，但它必须由**原当前 workspace／play 生命周期与已批准保存来源 owner**实现。parent 自己已经持有原 runtime/work/session、当前 document、request/run 和分支/聊天 locator，才能把本次真实 generate 与它们关联。`originalProxyRequest` 只是关联键，不是授权；不能把 `x-managed-document`、HTTP body、browser snapshot/nativeOutcome 或 Scope DTO 当这项能力。

返回 `null` 表示本笔不具备新来源资格，走原请求/保存；tool/group/quiet/动态事件或无可信 prepare 也应返回 null。返回对象为：

```js
{
  generation, userHandle,
  scope: {instanceId, workspaceId, runtimeId:'sillytavern', workId, sessionId, branchId},
  documentId, requestId, runId,
  identity: {kind:'single', character, fileName:'原名.jsonl', branchId},
  generationObservation, // 可选，仅原 Node owner 已核的观测；不是格式化权限
}
```

`character` 必须对应准确 work PNG；locator 来自原保存/恢复 reader，而非另建文件。接口不给 path、cookie、key 或 `leaseId`。真实 `request.user` 与目录由 child stock `setUserDataMiddleware/requireLoginMiddleware` 提供，parent 不能合成。

`assertPreparedCurrent(originalProxyRequest, exactReturnedObject)` 必须**同步**返回 true：当前同代、同文档、原 work/session 仍活动、原 grant/规则读取资格仍有效、本笔 request/run 仍是这笔已准入动作。false 或原 Error 都在发 body 前拒；不依赖浏览器 RPC 缓存可用，不自动重试。

connector 独立 socket 先 IPC 登记，随后原 `/api/ping` 仅用于实际账号认证。child 真实 Request 取得原 proof port 5000ms 短 lease，lease 只经同 child IPC 返回。另一个不可复用 generate socket 再登记完整原 body 字节并 ACK，然后才发送。child 核 raw-body 与真实账号后，原十四 fetch 末核同步释放 fence，不等模型终态。此 source supply 本身不提供上述真实 parent prepared owner；消费方必须实际接它。

## formatter 不能从盘 settings 冒名

supplier 可选 `trustedFormatterSource:{contract:'st-native-trusted-formatter-source@1',body}`，静态模块须导出 `formatter`：

- `captureGeneration({request,registration,baselineRecords})` 同步取得原 provider/mode/rowId/swipe、完整 baseline 和本代 opaque `formatRevision`；unsupported 返回 null。
- `readCurrent({request,context})` 同步回同本次原规则/设置 formatter revision。
- `formatCompleted({request,context,providerText,baselineRecords})` 精确复算原 cleanup、单卡已许可 Regex、reasoning、continue/swipe，返回 `{supported:true,row}` 或明确不支持。

child 的 stock formatter依赖 browser 当代 cleanup/Regex/reasoning 状态，当前没有已交可信同代 source。**这件最终供源不启 formatter，completion=false**。原 provider clone与已 atomic 保存 callback 接点已在实际固定源；测试中的注入 formatter只是隔离联用 oracle，不能作为用户能力。

原保存 callback仅在 stock `tryWriteFileSync` 成功后执行。同账号 owner核完整保存稿、唯一原 row/swipe，再沿原 completion owner写私有 journal；不改公开 records或模型正文，已提交错误不会二次 Save。Unsupported provider保持原 play，新增来源不授资格。

## 关闭与交付

parent 关新→排本批已 accept connector→私有 IPC关 child 新准入→排原 body/formatter/claim→原 child retire→process owner原退出。失败保当前 retiring和原错误，明确下一次关闭可重试，不重发模型或保存。产品实际 factory不启动服务；构建产物不运行源码 projector。

R2的 generated `ManagedService.handle`在首次异步前持一个私有 handle token，直到原响应 end/error/aborted、正常显式取消或本地处理终态才交回；token是本 connector 的 WeakMap身份，不是HTTP能力。`prepare`自身也在首次await前登记工作。`beginRetire`同步拒新handle及新prepare（包括无资格、非generate分支），已accept handle继续核原同步身份门并完成原流程，不能仅因retiring中断。handle覆盖prepare→send间隔与原forwarding寿命；`flush`等待所有已accept阶段settled后才报告原首Error。省略connector的旧usage不受这些新前提影响。

真实安装／实机后继、parent prepared owner与同代 formatter仍由原 consumer接线。本域 tests验证固定完整源、真实 IncomingMessage＋原 account/proof＋私有 IPC、精确字节与账号负控、显式 formatter联用、actual生成 ManagedService caller；无服务/listen/Page/model或用户盘。
