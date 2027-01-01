# 已审代码的显式 host-realm VM 执行域

新 normal composition 由宿主向 `loadPackage`、`loadPackageStaged` 或
`createCodeSnapshotFactory` 传入 `executionDomain: createCodeSnapshotVmDomain()`。
不传该字段仍用原 Node import/hooks 域；旧入口和旧 close/retry 合同不变。
VM 能力由创建子进程的宿主显式供应 Node 24.21.0 的
`--experimental-vm-modules`，缺能力明确拒绝，不能回退 hooks。

## 实例与依赖

`SourceTextModule` 不传 context，与调用方共用 host realm。模块 source 逐字来自
factory 私有核准 Buffer；不经 AST 投影，不从 TEMP 回读代码。TEMP 只保原资源邻接。
每次 `create()` 有独立模块图、JSON 对象及模块状态，验证实例不用于正式运行。
静态和动态 import（包括 eval / Function 中的 import）都核同一执行清单与 builtin 声明。
原 trust、expectedDigest 和 executionProfileDigest 身份计算不变。

`node:module` 的 named/default `createRequire` 是同一实例局部入口。
其 scope 内同步 require / resolve 核已声明 builtin 或 snapshot 代码，不使用全进程 hooks。
同步 ESM require 复用原 VM 实例；无默认出口返回 namespace，有 default 且无
`__esModule` 时用 Node 同形 namespace facade（live bindings 保持，核准 source 不改），
显式 `module.exports` 出口按 Node 返回原对象。含 TLA 的图执行前拒绝
`ERR_REQUIRE_ASYNC_MODULE`，正在评估的 require 回环拒 `ERR_REQUIRE_CYCLE_MODULE`。JSON import 必须有 `type: 'json'`；JSON require 保原
清单门。非本域 anchor 的 require 保 Node 原行为，不将本域约束扩成敌意 JS 沙箱。
`import.meta.url` 是本实例资源 URL；`import.meta.resolve` 核本域声明与资源路径。
原 Error、callback、ALS、函数 toString、live binding 及 lazy 状态保持 host 对象。

## 关闭与验收

close 先撤执行资格，TEMP 删除失败可重试；不成功释放 store，也不恢复执行资格。
VM 域没有进程级注册/解除步骤。闭域后 lazy import / scoped require 拒 `instance_closed`。
直接测试覆盖循环/TLA、JSON attributes、eval/Function 动态入口、CJS、两实例、核准
字节、Error identity、Mock、关闭重试；旧默认局部回归另跑且不加 VM flag。
本交件只供 SOURCE 与局部验证；normal entry、child flags、安装与实际 hooks 退场由父集成。

## 本次写入与恢复

仅三原文件、一个新 VM 模块及其直接 tests / 本文。三原文件完整前像在
`.local/code-snapshot-vm-20261124/before/`。失败精确返原域修，不触 SDK、prepare、
发行输入、Host 或用户盘。原受保护角色本次不可用错误为 magpie 无 gpt-6-sol
登录 route / Codex signed out，端点 `http://127.0.0.1:3425/v1/responses`，无产物；
本执行保同职责 fallback。独立 Critique 由父安排；安全冻结后释放本域写权。

本次默认系统 TEMP 的 `mkdtemp` 返回 EPERM。测试 child 将 TEMP/TMP 显式设为本交件
任务目录，终于回收其 mkdtemp 自有根，进程退出后恢复环境；没有改全局 TEMP 或生产路径。
