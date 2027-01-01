# 在同一原生模块路径消费可选记忆

完整记忆安装候选使用 `supplyDshMemoryNativeLiteral`，输入为已准 `supplyDshMemoryNativeSource` 的供件及实际最终 native 库存。旧 supplier 和开发调用继续保持原合同。

这条路线保留 `product/runtime/dsh-tavern/source` 的64个原生模块目标。仅将五个原调用文件的七个包名参数改为原包准确入口的相对路径：marked 16.3.0 与 chevrotain 11.2.0 使用原 ESM 入口；jsdom 26.1.0 使用原 CommonJS `lib/api.js`。`createRequire(import.meta.url)`、调用时机和加载条件不变。两处 plugin 加载继续在 enabled 和原 manifest 检查之后执行。

供应器核完整 caller 前像、包 manifest 和 AST 参数，仅返回投影及差额，不写原源码、不安装包。构建器只物化五件 changed overlay，其余59件直接复用原组；每个最终 target 只能由一个物化行供应。原宿主与记忆访问相同 file URL，因此不会像独立 bundle 那样复制 storage 的 WeakSet 或 AsyncLocalStorage。

第三方闭包、原包许可与 jsdom 的 xhr worker 仍由原完整资源组供应。prepare 现有 fixed-file literal 合同消费这些包入口，不新增 scopedPackageRegistrations 或运行时 hook。原计算型 controlled loader 用现有逐表达式 executionRegistrations 核准确源码与表达式，不修改检测器。

本窗以默认关闭 SOURCE 候选与局部 opt-in 取消/关闭 Mock 验收。普通 provider 仍默认关闭；实际启用的 owner、consent、来源见证及同版真模质量/成本由后续准确授权窗口验证。
