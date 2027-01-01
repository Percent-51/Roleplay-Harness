# ST 原生成请求与完成稿的两个可信接点

这两个 Node 模块供后继同 child bootstrap 使用，不新增 HTTP 权限、修改原卡或替代原生成结果。原 `chat-proof-port` 和 chat writer 仍持有账号队列与原 atomic 保存。

## 先登记专用 socket，再发送原请求

`createStTransportClaimRegistry` 由可信 bootstrap 注入 `assertTrustedRegistration`、`readAuthenticatedContext`、`readRawBody` 与同 child `proofPort`。parent 必须在禁止连接复用的专用 upstream socket 建连后，经私有 IPC 登记完整身份和实际 socket 四元组；收到 `registerTransportClaim` 的 ACK 后才发送原 body。child 在账号认证及原 body capture 后、任何 prompt post-process 前调用 `claimAuthenticatedGenerate(request)`。

登记形状为 `{generation,documentId,scope,requestId,runId,revision,leaseId,socketTuple,expectedBody}`。scope 是原六维 `{instanceId,workspaceId,runtimeId,workId,sessionId,branchId}`；socketTuple 是 `{clientAddress,clientPort,serverAddress,serverPort}`。child 从实际 `IncomingMessage.socket` 反向核四元组，并同时核 trusted context 和完整原 body 字节。body capture 与 private context 都由实际原 owner 注入；不能从 HTTP header/body 读取 lease。重复 socket、同 Request 二次 claim、错账号/scope/代际/body 均拒绝且不再尝试。登记 ACK 不是 provider start；原十四 fetch 点通过 `proofPort.providerStart` 再同步末核并立即释放 native fence。

`beginRetire` 同步关新登记/claim；`flush` 捕获当次 pending 批次，等全部 settled 后保批内首原错误；已向caller报告的历史错误只保诊断，不永远阻合法后继的关闭。`retire` 完成后撤未消费登记。模块不重试 IPC 或重发请求。它不创建 socket、IPC channel 或模型连接。

## Provider terminal、原 formatter 和原已保存稿联合核证

`createStTrustedTerminalRegistry` 注入同 child `readGenerationContext(request)`、`assertCurrent(request,context)` 和 `formatCompleted({context,providerText,baselineRecords})`。context 必须来自真实生成 owner，含完整 scope/document/generation/request/run、原 rowId/swipe、provider 和普通/continue/swipe 模式；不是 browser `nativeOutcome`。

`observeProviderResponse(request,response)` 只接原 provider owner 明确提供的 Response clone/独立 tee 支流，不消费原转发流；支持 stock `node-fetch` 的 Node Readable 和 Web ReadableStream。首版接受 OpenAI-compatible/DeepSeek 的单 choice 文本：非流式明确 `finish_reason:'stop'`；流式完整 SSE、stop 与 `[DONE]`。error、length、tool call、非 0 choice、reasoning 独立字段、坏 JSON、取消、非 2xx 都不能授完成资格。两种body和非流式均响应原AbortSignal，保原 Response/body read/AbortSignal 错误。tool/group/quiet/动态事件/不支持的 provider 仍走原 play；该新来源资格不开放。

完成 `verifySaved` 要求同 trusted generation、完整 baseline 与实际 atomic 保存后的 records，由真实 writer owner调用。原 formatter 必须精确复算 extract/cleanup/已批准单卡 Regex/reasoning/continue 或 swipe，不以本模块 trim/拼接替代；context 的 opaque `formatRevision` 由原规则/设置 owner 提供，格式化前后必须仍 current。只有唯一原 rowId/swipe、最终 mes 和原非目标消息完整相等才返回 terminal receipt；`readTrustedNativeTerminal` 仅接受本 registry 生成且未复用的对象，核同账号/context/current 后供 `owner.admitCompleted`。首次普通生成只允许 baseline 末尾新增一条 assistant；continue/swipe 只允许替换 baseline 唯一目标。格式化当前不具备可信能力时返回 `supported:false`，不伪补资格。

`beginRetire` 关新 observe/verify/read；flush 排空调用时已有 body/formatter 工作，allSettled后只报告本批首原Error；历史length/IO拒绝不会让下一合法完成后的retire永久失败。累积failure数仍可诊断，不 cancel 用户生成、不重 save。原已提交但核证失败保原稿，调用者不能把错误变成第二次保存；队列关闭不代持久修复或旧请求成功。

资格拒绝时仅cancel/destroy原owner供应的独立observer分支；原forwarding不变，原Error立即返回。Web tee cancel可以等待原forwarding，此Promise同步登记为已accept observer的子排空工作。关新后的flush/retire继续等这些子工作全部settled后才报告本轮首Error，不能在主观察先reject时提前交退场。开放态flush只承诺调用时的批次，真正退休先关新。没有自动取消原模型或第二Send。

## 实际下一接线

当前 `actualGenerateCaller:false`、`actualFormatter:false`。parent 后继必须提供专用 socket+私有 IPC、child 的 raw-body capture/认证 context、实际 provider clone，以及固定原 formatter 与 atomic writer callback。原 bootstrap/spawn/四 producer/17 fixed 本轮不改；旧未配置 usage 的 fetch/保存语义保持。
