# native 源码只在构建期接合

正常安装的 source 基线采用⑥第110冻结的 `c8f31d6 + modified7/added2`，native SDK 固定 `0.2.1-rc.2`。构建 supply 读取现成纯 transform，把 creator owner 两目标、SFX 双目标及显式 opt-in upload resolver 写入返回的固定文件对象；不在读取过程中修改源或注册 hook。

产品 builder 提供明确最终相对 `productModulesTargetRoot`，并以原九源冻结正文提供 `admittedAfter` Map。supply 逐全文比较 sourceRoot 的九个当前 after，拒 archive 或漂移；原 descriptor 作为 baseline 另保。输出为需替换目标的 patchedSources、固定新增 modules/normal runner、runtimeImports 和 after inventory，供①在正常构建合并到已有13组，单 target 只选一次，不热覆盖⑥资源。

注入 imports 在最终 source/runtime/module 位置之间计算相对路径。module 静态依赖保原源码及相对布局；原 registry 两个 SDK computed import、plugin 原 card-opening computed import精确投影到固定安装来源，不宽放动态 loader。旧 dev runner/hooks 不改，normal runner 的输出直接加载固定原 CLI 和预物化源码，不注册 runtime hook。

normal runner 保原 `dsh-creator-owner-control@1`、准确管理父 IPC、原 shutdown → SIGTERM 及 CLI argv 消费；仅允许固定安装 native CLI，构建时 upload opt-in 与控制 descriptor 必须一致。opt-in 的两份 FileUploads 都核同 `0.2.1-rc.2` 包，保原 Cordis shared symbols、SessionController 注册与撤销，不指主 Host SDK。

当前本域新增 supplier 和 tests 有权写；现 runtime source/runner、13资源组、normal恢复单源及八IO源冻结。normal runner 消费者实际写入留下一①明确源码窗，输出 supply 不表示已安装或已实玩。

## 两个已绑定音频包的原便携供源

`bound-audio-pack-supplier.mjs`仅读取当前旧CAS账中的通用BGM和通用音效两个固定UUID，返回原manifest、完整文件和署名／许可；没有新音频、转码或用户库写入。产品builder把它们物化到明确readonly资源target；用户v2库另经原`assetLibrary.inspectImportFile → applyImport`安装，不能把旧CAS目录当v2库复制。导入计划只缺失包install、同原contentHash已存在reuse；同ID用户差额、scriptRisk或已有未知回执需原owner裁决，不自动update/keep-both/二发。实际导入要等①拿到正式交棒及正常STOP后准确窗口。
