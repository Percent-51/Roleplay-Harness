# SillyTavern 受管理原生接入

本模块按 `docs/multi-runtime-interface-v1.md` 提供 `createSillyTavernAdapter`。它管理本批专用的官方 ST 1.19.0 进程、独立数据根和原生界面代理，不读取旧实例、配置或密钥。

## 行为契约

- `start()` 明确启动独立进程；工厂、目录查询不接管已有服务。两个端口都必须空闲，禁用3080/3181/3280。`stop()` 只结束本对象创建的子进程。
- 作品身份是 ST 的 avatar 文件名；会话身份是该作品原生 JSONL basename。标题只用于展示。
- `open(new)` 通过官方 `/api/chats/save` 新建具有独立 integrity 的原生会话；`resume` 先核实目标文件有效且存在。返回 `mounting`，原生脚本完成指定角色及会话定位、保存并检查服务器实际记录后，`confirmOpen` 才返回 `ready`。
- `resume` 挂载期间代理先阻止原生聊天写入；桥观察原生目标读取的HTTP结果与打开前原生快照相符后才释放写入。这样ST把加载错误吞掉并生成首次消息时，不会覆盖原会话。失败保留原存档及明确错误，修复连接后可以同局重附着重读。
- 代理原样转发原生页面、资源、输入和流式 HTTP；仅在本批受控 HTML 文档注入本模块桥。桥使用 ST 原生导出函数，不重写聊天渲染。代理仅解除原生响应的 `X-Frame-Options: SAMEORIGIN`，允许统一客户端嵌入；不修改官方源码。
- `close` 由仍挂载的桥停止生成、等待保存、核对服务器实际内容、脱离原生会话后回执。失败抛错，调用者须保留视图；不会删会话或停止服务。
- `edit` 直接打开该作品的原生 Advanced Definitions；关闭时取消尚未触发的原生角色保存防抖、调用原生保存并核对该请求HTTP结果及表单字段持久化，避免关闭外壳丢失最后编辑。
- 导入只接受调用者明确提供的卡片字节，通过官方 API 导入，不执行来源脚本。没有模型配置不影响目录、原生编辑和会话定位；真实模型调用须另行配置及验证。
- 桥回执使用每次打开随机能力值；回执身份必须与请求一致。取消 shell 等待不代表原生操作回滚；不得自动重试新开。
- 原生ST的Cookie名称只按机器名区分、浏览器Cookie又不按端口隔离。代理因此为每个受控端口增加Cookie命名空间，入站只逆映射本实例Cookie；不转发或覆盖同主机其他ST/应用Cookie。
- 数据根与控制目录各持有排他lease；不同端口也不能双写同一数据根或控制目录。正常stop保存恢复记录后释放，父进程异常退出不自动抢锁。宿主可显式调用 `managed-service.mjs` 的 `recoverSillyTavernDataLock({dataRoot,controlRoot,expectedLeaseId})`，只有记录的父/原生PID都已退出且身份一致才备份并释放；它不会杀进程。
- 每次原生文档加载在原生初始化前执行bootstrap，取得该票据的新文档代际，并给原生fetch/XHR附文档身份；代理拒旧文档API读写及回执。同URL显式重载会重新定位并等待新回执，不使用旧ready。
- 客户端重启后同身份`resume`换新票据，也先撤销旧文档API权限并排空其已入站存储写入，再读取会话和返回新票据；期间不允许旧文档重新attach、导航或关闭抢占。排空失败保留原active及原权限状态供恢复，不返回新票据。
- `nativeHomeUrl`为受控管理票据，提供原生导入与设置；`closeManager`等待当前原生请求结束、停止生成、保存当前原生角色/聊天及设置，核HTTP结果后脱离。失败保留管理页，不因点击完成而伪closed。
- 原生世界书编辑使用私有防抖；关闭时比较原生世界书缓存与磁盘，仅将未持久化差异经原生立即保存接口flush并核读回，不靠固定等待猜保存完成。文档换代先撤销旧API权限并排空已入站存储请求，再取新快照，防旧请求晚落盘覆盖。
- ST 1.19.0的内嵌世界书导入会更新隐藏world字段却遗漏角色保存。桥在原生导入产生该字段change后核书全文、调用原生关联保存并读回，保留Yes/No选择；No不导入、不补关联。固定版本的内嵌世界书确认弹窗只在玩家实际affirmative时登记导入意图，`close`和`closeManager`等待导入到达change及关联保存，不以旧同名关联推断本次导入完成；未完成超时明确失败保页。书文件或角色保存失败显示关联未保存并阻止关闭，原角色数据保留；用户通过原生“Import Card Lore”或“Link to World Info”重试，核书与关联实际持久化后再关闭。原卡源文件不修改，不替用户同意世界书或脚本，不自动恢复旧未关联实例。

## 许可和交付

### Windows 正常 stop 与无 Git 发行版本

Windows 受管子进程沿专属父子 IPC 接收一次正常停止请求，再触发原 ST `SIGTERM` handler，由原 stats/plugin/cache 清理完成后产生原退出值；不使用 Windows `child.kill()` 充作正常退出，不改退出码。父对象先排已接纳存储尾，再关代理，等待原 child exit0 才释放 lease；缺 IPC/原 handler、清理失败、超时或非零退出均保原错误与恢复锁。非 Windows 原 SIGTERM caller 保留。原 `close` 的生成/保存/读回/detach ACK 仍在 adapter 层完成，服务 stop 不替代这个确认。

`installation/native-lifecycle-source.mjs` 在正式 build-time 对原 `src/util.js:getVersion` 唯一 Git 条件加 `.git` 存在检查：无 `.git` 的发行包读取原 package.json 版本/agent、Git 字段沿原 null 与 isLatest 默认，不启动必然失败的 Git；有 `.git`（目录或 worktree 文件）保原查询/异常语义。生成新不可覆盖供应，不改 vendor、旧安装或运行时源码。Windows 父进程 preload 与改后的 managed-service 必须同版供应；安装与当前失败代恢复由原现场 owner执行。

官方发行物及依赖许可保存在本批 `analysis/multi-runtime-20261115/vendor/`，ST 为 AGPL-3.0。桥接代码与源文件保持可检查；不以本项目许可覆盖 ST 或依赖。此模块不进行发布。

可执行工厂、实际参数及证据以本部 `analysis/multi-runtime-20261115/st/HANDOFF.md` 为准。

## 统一执行源码入口

新增的统一内容执行使用包出口 `./unified`（`unified-entry.mjs`）。原 `.` / `./batch` 与默认原生调用保持；Helper、Quick Reply、角色脚本确认和 Group 都由同一 canonical 工厂按现有选项组合，不从旧安装包镜像读取。Group 默认关闭，身份/保存/取消仍沿原 adapter。

Helper 正规集成直接消费 `vendor/helper-4.12.1` 的已编译资源，并在源中调用同包的 `helper-integration.mjs`；没有已编译资源时，显式启用 Helper 的新统一构造保留原读取错误，不退到旧 minified overlay。源码、原锁与生产 build 已归入同包；构建方法和独立许可见两个 vendor 的 `UPSTREAM.md`。源码入口归并不等同于原卡完整发送验收。

消息姓名与头像由原行身份投影；Quick Reply 草稿回执只在原动作及保存真实成功后出现。Helper binding、世界书写结算与角色弹窗 reader 在普通模块中导入/导出，不在 HTTP 响应上叠 runtime 字节补丁。

该统一工厂及依赖不从 `analysis/` 读取运行时源码；legacy `./batch` 保留原调用者提供本批发行路径的合同，不能拿它作为新统一工厂的隐藏供件。原 ST 发行目录仍由调用者通过 `distributionRoot` 显式提供。

ST 原生初始化欢迎、选择原卡后内嵌世界书/正则确认都属于准备阶段，与 Helper 角色脚本许可分立；`APP_READY` 只表示初始化完成，不表示原卡确认完成。新统一入口允许明确退出尚未确认的准备：先撤当前文档权限，排空已接纳存储请求、核原档，再取消挂载占位；不删档、不替用户确认。桥在原选择与目标快照验证完成、全部原 Popup 关闭、已同意世界书导入及关联保存核实完成、同档身份通过后才领取可写门，再保存原指针、聊天并核盘。领取后关闭等待该定位终态，不覆盖在途 open。正常已定位会话仍经原生成忙态、保存、核盘与关闭 ACK。

统一文档实际 pagehide 回报其当前 token/document 退休。尚未领取可写门的准备在关闭/撤权限并排空期间仍接受同代精确退休；排空失败保留当前对象及错误，已退休文档不恢复旧写权限。只有这个 adapter 确认同代文档已退休，统一 host 才允许显式 resume 同一 work/session，经原排空与换票据接回；其它仍连接 view、活生成和其它会话不自动释放。旧普通 native caller 默认行为不变。
