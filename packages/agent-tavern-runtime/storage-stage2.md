# AT 存档：正式宿主增量写入

桌面与移动共用的 AT 宿主默认以 SQLite 新建存档、另存分支和恢复到空位置；`RPH_AT_SQLITE=0` 只将新目标切回 JSON。直接调用 `createSessionStore` 的独立工具仍显式传 `sqlite: true` 或设 `RPH_AT_SQLITE=1` 选择 SQLite。已有存档由实际文件识别，不因开关改变格式。同一 ID 若同时存在两种文件则拒绝选择。字节型校验器、虚拟文件系统和原有 JSON 档继续使用 v1。

迁移在新的空目录进行：使用原 `createPortableGameSession` 校验 JSON 副本及五维身份，再交由开启开关的 `store.restoreSavedSession`。禁止覆盖同名原档。退回 JSON 时由原导出端取得完整 v1 或 ZIP，在关闭开关的空目录恢复；记忆随原 ZIP 独立迁移。没有第二套交换格式。

v1 备份把作品、主档、分支及记忆合并为单个 `works/<id>/snapshot.json`。实测大卡原记录约 49 MB，千楼主档和分支各约 12 MB，已超过普通单项 16 MiB。仅备份读写允许该路径解压到 96 MiB，超过 16 MiB 用标准 ZIP Deflate；原 64 MiB 包、128 MiB 解压总量、100 倍膨胀率和 16 MiB 普通文件上限不变。调用方明确的单项限制优先。CharX 与通用 ZIP 不启用此例外。

每会话独占一个 `.at.sqlite`。存档头、按位置排序的楼层、按请求 ID 索引的回执同一事务提交；接纳、正文、结算、清除归档意图、终态仍是独立持久化边界。热路径只写变更尾楼或单条回执及必要的头。低频编辑、回滚和分叉可遍历全档；分叉生成独立文件，不依赖主档继续存在。沿用单写者、修订/代际围栏及冷读全量校验。SQLite 使用回滚日志，逐次关闭连接，避免删档与改名遗漏常驻 WAL。

验收以同源千楼、三次真实宿主离线发送、正文后故障重开补算、T970 分叉切回及原 JSON/ZIP 全量回导为准。Windows 进程写入字节包含回滚日志、记忆库及其他宿主写入；与单纯序列化字节分列。

## 主笔上下文中的状态引用

存档和 `authoritativeState` 保留所有字段完整原值。只在主笔请求中，若最近已提交变化的单个对象或数组序列化后达到 8 KiB，`recentStateChanges.fields` 用 `{key, valueFrom: "authoritativeState"}` 引用同一请求中该键的完整值，不再复制第二份。键是字面键，不解析为路径。保留来源楼、修订号和所有变化键；小值仍内联，`rejectedUpdates` 和结算协议不变。阈值只决定是否重复内联，不限制原值、历史或数组长度。

## Windows 离线复现

在仓库根下运行；`$source` 是含 `work.json` 与 `saves/line-1000.json` 的只读基线。报告目录、可选的大档目录须已存在。每次运行使用新子目录，不覆盖旧样本。

```powershell
if (!$env:RPH_STORAGE_ROOT) { $env:RPH_STORAGE_ROOT = Join-Path $HOME RPH-Storage }
$source = "$env:RPH_STORAGE_ROOT/test-runs/rph-window-20261212/large-intact-1000-v17-desktop-ui-t4yDVR/native/agent-tavern-cards/bg-large"
$env:RPH_TEST_OUTPUT = "$env:RPH_STORAGE_ROOT/test-runs/rph-stage2-20261213"
$env:RPH_STORAGE_BENCH_ROOT = Join-Path $env:TEMP "RPH-Stage2-20261213/storage"
node --expose-gc tests/desktop-product/stage2-at-compact-20261213.mjs $source
node --expose-gc --max-old-space-size=6144 tests/desktop-product/stage2-at-sqlite-20261213.mjs $source
```

紧凑 JSON 基准对同一档交替原子替换五次，比较单次写入中位数，另取冷读核对。增量基准使用 Windows `Win32_Process.WriteTransferCount` 两次采样之差；计时不含查询计数器。`*-normal.json` 是固定回复的宿主正常追加，`*-injected.json` 是独立进程在首次进入结算时退出并冷启动补算，`report.json` 汇总实际耗时、分支与 ZIP、记忆、旧 JSON 的逐项回导结果。首轮会同步旧局记忆，不能用后两轮写入规模代替首轮。

## 千楼宿主热轮剖析

`node --expose-gc --max-old-space-size=6144 tests/desktop-product/stage25-at-profile.mjs $source $output` 在新的输出子目录恢复同一千楼基线。沿用上面的正式宿主、固定主笔与结算回复，分开记录首轮旧记忆同步与后续热轮。以发送到终态快照的墙钟计时为准；V8 调用栈采样近似分摊耗时，不将采样时间解释为精确 CPU 或物理写盘时间。每轮计时结束后用独立存储实例冷读校验完整会话。

常规发送时，内核只读使用已校验、已冻结的会话头与两次尾写结果，保留文件代际和修订围栏。默认存储 API、传给会话配置器和结算器的会话、返回给调用方的结算状态仍是可改的独立副本。作者规则只复用冻结世界书和冻结变量表对应的静态命中行；切换世界书或变量表重新匹配，不缓存当前正文、变量值、预算或作者更新声明。

在命令末尾追加旧剖析目录作为第三个参数，脚本会用当前口径对两组原始 `.cpuprofile` 重新分类，输出 `comparison.json`。2026-12-13 的 1,000 楼、13,000 条世界书离线样本（Node 24.24.0）中，T1002–1007 六轮墙钟中位数从 2,031.08 ms 降至 1,154.94 ms；首次构建设定检索索引的 T1001 仍需 5,561.31 ms。后续热点是宿主全历史投影和回调隔离副本。此数据不含模型等待，也未测浏览器渲染。

阶段 3A：订阅 Node `diagnostics_channel` 的 `rph.at.sqlite` 可按文件观察成功的 `write`（含同步提交、关库和新建改名）以及 `read` / `header`（含解析、关库）耗时 `ms`。不记录内容。数据库文件净增长不等同于设备写入量；逐轮核验冷读独立计时，不加进玩家回合耗时。
