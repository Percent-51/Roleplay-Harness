# D1–D3 游玩请求与恢复：双端接线

## df47923 能力对照（普通发送）

|入口|已有|缺口与处理|
|---|---|---|
|ST 原卡壳|会话排他、原子提交、可按 ID 停止|补成功凭据与查询；无凭据不猜失败|
|AT|hostRequests 受理、内容绑定、终态、结算补算|接线用 accepted；失联的未决记录为 unknown|
|LW 作品包|runId、原楼恢复、异步场记|补按提交 ID 查询；不能从 revision 推断成功|
|LW 原生实例|readRequests、原运行实例查询|保持原实例能力，不混用作品包分支|
|工坊隔离试玩|本次试玩会话的请求表|不延伸为跨进程幂等；会话丢失核对试玩历史|
|工坊目标|scope + goalId、checkpoint、版本确认|不走 playSubmit，读原目标，禁止另建目标充当重试|

## v17 / v27 普通发送

认证 POST /api/rph-0.2，沿用 play 服务 playStatus / playSubmit / playRead / playCancel（客户端 api.play.submit/read/cancel）。`scope={runtimeId,workId,sessionId}`。发出前同步锁定提交按钮，保存 scope、当前 branchId、草稿与附件、唯一 requestId。双击属于同一操作；两个不同 ID 是两次意图，不能按文本去重。`submit({...scope,text,requestId})`。丢响应先 `read({...scope,requestId})`，只在原窗口、原作品/存档/分支、当前请求且 ID 相符时采用。没声明 requestOutcomeQuery 的入口普通 read 核对，不重发。取消针对发出时的 scope，`cancel({...scope,runId})`，普通新发送 runId 取绑定的 requestId；不要从切档后的活动卡片取值。中止浏览器等待不等于模型停止。旧无 ID 调用不享受新保证。

|requestOutcome.state|动作|
|---|---|
|accepted|已接收仍在处理，禁止重复提交；不是 pending。可核对或停止本次|
|terminal|outcome 为 completed / failed / cancelled。已完成采用原快照；失败或取消检查阶段与已写正文，保留未提交草稿|
|not-accepted|原请求账能证明尚无受理；确认旧发送不再在途再允许提交|
|unknown|缺证据、失去运行实例或不支持。保留输入与附件，提示重开原档核对，不自动重发|

读取失败、作用域不符或无法核对视作未知，勿把网络异常当作用户取消。完成指本次前台提交，不保证异步场记成功。优先读取原快照的恢复标记、settlement / settlementPendingTurnId、lwChronicler，使用宿主提供的原楼补算或恢复动作，不再次普通发送。请求内容冲突 REQUEST_ID_CONFLICT；过期取消 PLAY_REQUEST_INVALID 或无操作，均不追停当前生成。旧试读、分叉及编辑按各自既有契约，不以普通发送凭据推断成功。

## D1–D3 交接：已有宿主可直接接入的行为

一次用户意图对应一个全新 `requestId`，直到核对结束都不能换 ID 再发。普通 `playSubmit` 成功可直接采用提交快照；**不要求回包必含 requestOutcome**。查询时它才是必须核对的凭据：`{requestId,state,runId?,outcome?,error?}`。`playStatus({runtimeId}).requestOutcomeQuery` 仅表示支持带 ID 读取。`playRead` 总是返回当前快照，不是承诺重放旧楼画面。窗口重新挂载时，即使 scope 相同也要用本地挂载代次拦掉过期回调。

|入口|原 ID 核对、停止与重开|操作边界|
|---|---|---|
|ST 原卡壳|运行中 `accepted`；普通成功随玩家消息原子提交；挂载重建凭据|仅限仍保留的消息。命令、编辑、旧楼未记录或提交前中断均不保证可查，缺凭据为 `unknown`|
|AT|请求账绑定原操作；未受理 `not-accepted`，旧进程遗留未决 `unknown`；失败/取消查终态|同 ID 不同内容 `REQUEST_ID_CONFLICT`，不能换 ID 绕过。正文已落库时先看结算状态|
|LW 作品包|运行中 `accepted`；前景与提交 ID 同一 SQLite 事务，按当前分支查询；无凭据为 `unknown`|`branchId` 用快照顶层原分支，不用可能带开场编码的 `memoryScope.branchId`。冷开先 `playOpen({...scope,intent:'resume'})`|
|工坊|`workshopTrialRead({trialId,request:{...scope,requestId}})` 只查原试玩，停止 `workshopTrialCancel({trialId,request:{...scope,runId}})`；AT 走原生请求账，ST 与小说试读用实例表|试读关闭、重启失去原实例或 `WORKSHOP_TRIAL_MISSING` 一律按未知核对。持久 `/goal` 用原 `scope + goalId` 读取，不复用游玩请求号|

`REQUEST_ALREADY_COMMITTED`（ST/LW）、`ST_SESSION_BUSY`、`TURN_BUSY` 均先读原档，不触发自动补发。若网络在锁定前中断，查到 `unknown` 时保留草稿，不能仅凭 `idle` 或正文相同宣称未受理。附图识别、外部工具等独立副作用不在正文去重承诺内。

`playMethods` 只列共享游玩方法；AT 专属 `playDiagnostics` 仍通过认证 RPC 直读，能力由 AT 的 `playStatus.playDiagnostics: true` 标明，不将它当作共享游玩操作。共享网关只有显式注册 LW 适配器时才提供 LW，不改变全局默认运行系统。

### 准备期与切档

正式宿主的普通发送从进入 `playSubmit` 准备阶段即绑定原 scope 和请求号。准备期 `playCancel` 同样传 `runId:requestId`；`PLAY_SUBMIT_CANCELLED` 表示本次在引擎受理前被叫停。已开始的单次识图不承诺退费或物理中止。准备中尚无引擎凭据时查得 `unknown`，不要重发。LW 文字和图片都绑定读取时的开局、分支和楼层；`LW_TURN_MISMATCH` 保留输入、重读原档。若取消先于发送到达宿主，必须核对原 ID。

LW 包（`protocol: "lw-work/v1"`）请在按下发送时从**所见快照**冻结 `lwRetryTarget:{workId,sessionId,openingId:opening.id,branchId,turnCount,turnId:lwChronicler?.turnId ?? null}`，普通发送或原楼恢复都可携带。这样连宿主开始准备之前的跨窗口推进也会拒绝。未带该字段只能保护宿主读到快照之后的变更。

### 已有正文：只补算；未有正文：按原阶段重试

- AT：`settlementPendingTurnId` 可用 `playRead({...scope,waitForSettlementTurnId})` 等待。`settlement.status === 'failed'` 才按提示用 `playAction({...scope,requestId:新操作ID,actionId:'message:retry-stage',payload:{stage:'settlement',messageId}})`。
- LW：`lwChronicler:{turnId,turnNumber,messageId,status}`，`pending` 可用 `playRead({...scope,waitForLwChroniclerTurnId:turnId})`。`failed` 同上调用 `playAction`，改为 `payload:{stage:'chronicler',branchId,turnId,turnNumber}`；`unknown` 先核对，`settled` 不补算。
- LW 正文前失败：`lwRecovery:{id,turnNumber,stage,code,completed}`，`completed` 是可复用的岗位计数，`stage` 是安全续跑起点，不一定是断流岗位。例如主笔中断但上一判词未过硬账校验时，从判官开始。界面应写“从判官继续”，不能据此写“判官断流”。玩家确认后在原档用原输入、原动作和原配置 `playSubmit({...scope,text,requestId:新尝试ID,lwRecoveryId:id})`，不自行拼接残稿。`LW_RECOVERY_STALE` 重读，`LW_RECOVERY_CONTEXT_CHANGED` 先还原配置或明确另开。主动取消不留续跑点。
- ST：桌面宿主 `stShellState.snapshot.messages[].variableUpdate` 为 `{status:'missing'|'applied'|'failed',changes,issues?}`。这是本次回复的协议诊断，不是剧情合理性判断。`missing` 不等于故障，只有期待变量更新的作品才值得显示；容错模式可有部分成功，严格解析异常由提交失败返回（无新楼）。不自动二次调用。旧快照缺字段不反推历史。共享网关只投影运行结果与阶段，原卡面板取正式宿主原生快照。

验证入口：`tests/desktop-product/d1-d3-request-outcome.test.mjs`，真实认证 HTTP、受控模型端口；验证到共享快照校验层。v17 发送/停用同一 ID，v27 将 `pending` 的请求判断改为 `accepted`（场记 `pending` 不改），双端各验切档、重挂载、草稿和阶段按钮。
