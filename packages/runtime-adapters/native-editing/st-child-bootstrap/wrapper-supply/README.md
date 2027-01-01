# Unified outer wrapper 接回原 Node 编辑 accessor

本增量只在构建期修改准确完整 `unified-host-candidate.mjs` 的返回对象：原 `...native` 后，只有 `native?.nativeEditing !== undefined` 时显式转交同一个 `native.nativeEditing`。不序列化／复制／代理其对象，不调用 read/save，不增加新的 owner 或启动行为。旧底层未供 nativeEditing 时 outer 返回不新增该 field。原 stop 与 native 当前运行状态／Error 门不变。

`unified-native-content-entry.candidate.mjs` 两个原分支已把完整 options（包括 nativeEditing）传入 nativeOptions，故不改该入口或 canonical factory。父调用 `supplyStUnifiedNativeEditingWrapper({source})` 取得完整 after，合入目标固定源树；本目录保存实际 current before/after。源漂移或重复供件直接拒绝。

Bootstrap 的 `buildStChildBootstrapSupply({sourceRoot,authorityRoot})` 原算法接任意已准完整最终 authority manifest（合同 `st-native-editing-supply@1`／ST1.19.0），并不固定只能 R3。父本次应指向最终 R4 完整供树，再合入两固定 bootstrap 文件；历史 generated/R3记录保留，不用它替代最终 authority。
