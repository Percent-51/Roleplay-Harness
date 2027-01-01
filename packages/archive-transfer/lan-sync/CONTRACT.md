# LAN Direct Sync v1：一次配对，逐档迁移

## 宿主接入

可信壳先正常关闭游玩宿主及 SQLite 写者，在两端独占离线维护期，不与其他维护程序并发。先完成挂起事务恢复，再允许操作。维护控制面留在现有本机认证端口，页面、卡片和模型都不持有网络密钥、根路径、迁档文件、作品对象或原始异常。不要把维护端口开放给 LAN。

启动监听、发起连接、列出回执都会先通过底座 offline 锁恢复未完成事务；恢复失败不得继续。壳须在整个预览、审批、收发及回滚期间保持维护独占，不能只靠单次导入的文件锁。内核不读取设备凭据或供应商配置文件，也不迁移作品本体。

从本目录 `index.mjs` 导入：

- `await startLanSync({dataRoot,scratch,sessions,host='127.0.0.1',port=0,approve,codeTtlMs=120000,sessionTtlMs=600000,timeoutMs=15000,maxBytes=16777216})`：只绑定选定的私网 IPv4 或回环，返回 `{invite:{host,port,publicKey},code,expiresAt,close}`。每次开启只接纳一台对端；重新配对先关闭再新开。二维码只含 invite；接收方另输六位码。手输时由壳用 `await readInvite({host,port})` 取回公钥，两端显示 `fingerprint(invite)` 并由用户核对一致后才允许输入码。不可从未经核对的网络广播信任密钥。配对码仅可信壳短时显示，不持久化、不放 URL、不进日志。
- `await connectLanSync({...本地选项,invite,code})` 返回壳内 `{plan,sync,close}`。两端 scratch 是宿主专用的已存在私有临时目录，必须位于 dataRoot 外。sessions 是用户本次授权、已安装作品的本地会话槽数组，最多 64 项；即使要接收新档也要先由宿主登记空槽。每项固定 runtimeId、workspaceId、workId、sessionId；ST 可传 cardRevision，AT 内置作品带 pack，LW 传 openingId、packageRevision、可选 openings。严禁从页面或对端取文件路径、作品对象和工作区。每棵 AT 树仅选一个入口。
- `await client.plan()`，返回 `[{id,status,local,remote}]`。摘要为 {runtimeId,workId,sessionId,branchId,revision,turnCount,digest,bytes}，空槽/缺作品为 null。id 是本次计划的随机项目号。客户端按本端视角显示 identical / push-clean / pull-clean / conflict / work-missing；空槽对空槽省略。摘要只传元数据，本地复用离线导出和只读校验，有线性扫描开销。完整内容包括整棵树、专属记忆与媒体；revision 和 turnCount 只描述选中分支，ST 计用户消息。摘要、基线和分片在加密通道内交换。
- `await client.sync({id,direction:'push'|'pull',confirm:true,strategy?})` 每次只处理一项。identical 直接回 {status,bytes:0}，work-missing 同样零载荷。clean 只准指定方向，省略 strategy。conflict 须先显示双方状态并明确选择 keep-both-branch 或 replace-with-pre-snapshot。接收推送还须经服务端本地 `await approve({status,local,remote,strategy,choices}) === true`，status 按发起方视角，local 是接收端；未授权默认拒绝。拉取的接收确认由发起壳负责。先按底座实际预检 choices 判定；不支持的选择拒绝，不自动换策略。成功回 {status,bytes,snapshotId,importedSessionId,branchMap}，snapshotId 只对接收端有效。并存后原线仍在，不将两条不同时间线标为一致。下一次操作须重新 plan。
- `await rollbackLanSnapshot({dataRoot,snapshotId,confirm:true})` 只由接收设备可信壳在离线期调用，不存在远端回滚路由。用底座快照复核新进度，拒绝陈旧回滚。结束时双方 `await close()`，断开连接并丢弃会话密钥；关闭维护界面再启动游玩。

接收端壳可调用 `await listLanReceipts({dataRoot})` 读取每个会话槽最近一次接收的本地回执，含 runtimeId、workId、sessionId、snapshotId、importedSessionId、branchMap、bytes、status、receivedAt。断线或关窗后不依赖发送方提供快照号。回滚只接受本机登记的快照；成功后撤掉该槽基线，其他作品不受影响。并存后不建立相等收据。回执写入失败或硬退出造成回执缺失时按未知处理，交本机离线维护核验，不能用缺失推断未提交。

### 向导与宿主分工

1. 展示设备地址和临时二维码，收码端扫描或手填地址并核对指纹。壳将二维码解析为 invite 对象，不打开 URL。失败五次或过期后重新开启，生成新公钥与配对码。
2. 按 runtimeId/workId/sessionId 展示预览；分别显示两侧分支、轮数和修订。clean 显示传输方向；conflict 先选接收设备，再选并存或替换，不预选覆盖。并存时 ST 建独立会话，AT 重映射整棵会话树，LW 保留原活动线并导入新分支。work-missing 引导安装并重新选择会话槽。
3. 服务端壳实现 `approve(preview, signal)`，第二参数是 AbortSignal。建议用户在发起推送前已在接收设备核对并授权该档的当前摘要、方向和策略；回调在单请求时限内核验，超时或断开要撤销待确认 UI。无授权、返回非 true 或过期不提交。每成功一档刷新计划。收到不确定结果，先在接收端列出本机回执并核对实际进度；回滚还须用户单独确认。

## 线协议和冲突判定

GET /v1/invite 返回临时 X25519 公钥；POST /v1/pair 用固定公钥和客户端临时密钥协商密钥，以 AES-256-GCM 密封六位码；恒时比较，五错锁定，过期、已用拒绝。成功回密封随机种子，HKDF 派生本次会话的加密和 HMAC 密钥，不传可复用明文令牌。其余 POST /v1/plan、/v1/put、/v1/get、/v1/ack 仅限该会话，方法、路径、单调序号和方向绑定认证；一问一答，禁止并发和重放。只接收发往监听地址的 Host；拒绝 Origin、代理转发和浏览器跨站请求，无 CORS。严禁代理、重定向、主机名解析或公网回退。

双方同一 runtimeId/workId/sessionId 对应一份迁档单元，分支变化是内容变化。两端均有存档时，只接受完整摘要相同或双方最近一次成功同步收据匹配的等价状态。对上次共同收据只有一侧内容变动，才允许单向 clean；双方都变、无共同收据或收据不一致一律 conflict。不同设备 workspaceId 重绑后允许双方摘要值不同。未安装/未授权的槽统一 work-missing，不披露原因。已安装但版本不匹配由离线预检阻止。不会根据轮数或 revision 猜测祖先，也不传播删除。

状态：关闭 → 等待配对 → 已认证 → 摘要预览 → 确认 → 完整收包 → 校验/离线预检 → 重新核对目标摘要 → 单档原子提交 → 确认收据。传输为有限长 HTTP 二进制记录；分片最大 64 KiB，单档最大 16 MiB，控制信息最大 64 KiB。不得流式写活档。双向复用 RPH-XFER-1 的 guard、unpack、SQLite 检查及 SHA-256，并额外拒绝供应商配置、设备授权与本机路径。对端不可指定目标路径。未收齐、篡改、拒绝、过期均不提交；提交中抛错由既有 journal 恢复。进程硬退出后下次离线操作先恢复 pending；在此之前禁止启动游玩。提交完成但回执丢失是结果未知，不承诺跨设备分布式事务，重新读取两端及快照，禁止自动重发。临时目录若因进程硬退出残留，由壳确认无活跃任务后清理。

## 错误与前端动作

**写请求已发出而未收到认证成功回执时，优先显示「结果待核实」。** 这也包括超时、断线、会话过期或响应校验失败。关闭会话，先核对接收端本地回执、活档和快照，再重新配对预览；不要根据网络错误判定「未写入」。以下为正常收到明确拒绝或尚未发送写请求时的处理。

只向上层返回稳定 code，不展示堆栈、路径、令牌或原始报文。LAN_ADDRESS / LAN_ORIGIN：选择本地网络并检查可信壳；LAN_PAIR_CODE / LAN_PAIR_LOCKED / LAN_PAIR_EXPIRED / LAN_PAIR_USED：重新输入或重新开启；LAN_AUTH / LAN_REPLAY / LAN_EXPIRED：关闭旧会话；LAN_INPUT / LAN_LIMIT / LAN_TIMEOUT / LAN_INTEGRITY：拒绝本次传输；LAN_CONFIRM / LAN_DIRECTION / LAN_STALE：重新预览确认；LAN_BUSY：等待本次操作完成；LAN_DISCONNECTED / LAN_UNKNOWN：先核实接收端；LAN_STORAGE：检查本机存储后重读。TRANSFER_SECRET 禁止传输，先在本地移除敏感内容；TRANSFER_WORK / TRANSFER_PENDING / TRANSFER_BUSY / TRANSFER_CONFLICT / TRANSFER_STALE 等沿用底座，分别检查作品、待结算、占用、可用策略和快照新鲜度。禁止异常时自动改用覆盖。

## 与离线迁档的边界

复用本仓 AGPL-3.0 离线迁档实现：上级 index.mjs 提供四个迁档和回滚入口，bundle.mjs 提供包校验与扫描，transaction.mjs 提供离线锁及恢复。仅为区分空槽与坏档调用同仓 ST、AT 适配器和 LW 原生文件定位函数。新增的配对、加密传输和两端收据解决离线文件本身没有的身份与分叉判定问题，不需要修改根导出。

只接收宿主选定的会话，不提供任意目录或整库同步。字段名、键值对、嵌套 JSON、常见 Base64 文本、SQLite 行及媒体内容均按底座规则和本层设备信息规则检查。检测命中整档拒绝，不删改正文。扫描不能识别任意伪装或隐写；不要将凭据写入剧情、附件或自定义字段。

仅交付服务核心。扫码、设备确认和选择策略由桌面/Android 壳实现；绑定具体 Wi-Fi 地址、系统本地网络权限、防火墙、AP 隔离及真机互通需另验。

LW 仅在主存档 SQLite 的 `branches.actor_models_json` 接受宿主写入的角色通道标识三元组。通道 ID 必须与供应商 ID、模型名精确对应；只迁移选择，不迁移连接、授权或端点，目标须自行配置同名通道。其他位置的供应商字段仍拒绝。原生嵌套 JSON 按解码后的键和值核查本机路径，避免将转义换行当成共享目录。
