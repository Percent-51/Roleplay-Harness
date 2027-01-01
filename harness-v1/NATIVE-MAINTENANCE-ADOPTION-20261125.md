# Native harness 六源维护采用

本次只采用已经独审的 normal304 六项 harness 累计源码；权威供件为 `.local/clean-runtime-20261124/engine-decomposition-0.2-20261124/native-harness-maintenance-supply-20261125/SUPPLY.json`，完整正常图准据为 `.local/clean-runtime-20261124/engine-decomposition-0.2-20261124/guards-independent-packages-consumer-20261125/INDEPENDENT-VERDICT.json`。

## 采用范围与语义

- `harness-v1/execution-coordinator.mjs`：10401 → 14025 B
- `harness-v1/memory-store.mjs`：12758 → 19645 B
- `harness-v1/sqlite-store.mjs`：35111 → 43077 B
- `harness-v1/runtime.mjs`：30569 → 31149 B
- `harness-v1/store-context-owner.mjs`：新增 558 B
- `harness-v1/committed-value-projection.mjs`：新增 5880 B

coordinator、committed-value-projection 与 store-context 必须保持同一 Node 模块身份。原公开 snapshot/readRecords/findCompleted 仍为隔离只读；无私有能力的 custom caller 保持原完整验证。原同步 harness openInstance/createHarness 不新增准备前提；committedPrefixObserver 只在明确注入时接纳与通知成功 commit。私有 witness 的 read/readHead/findCompleted/assertCommittedPrefix/readPrefix/getPreparationCostMs 由实际 store 提供，不复制到 browser 或公开 DTO。

memory 累计使用 15286 → 15710 → 16187 → 17059 → 19645，保住 store-context 注册，不采用更早 15763 的 wholeafter。首次隔离、prefix/proof/fold/append/final 成本仍在原预算内；cold250、真实 normal/Hostcold/模型与 Windows 行为仍未验收。native Runtime/entry/factory 的后继采用由其原 owner 承担，本次不改这些调用方。

## 恢复与验收

四个既有 untracked 文件已在 `%TEMP%/RoleplayHarness-harness-native-maintenance-adoption-2WYWnz` 的 before/ 下保存完整前像，两新增文件的原不存在状态记在 PLAN.json。恢复前核当前全文，若出现后继编辑交原 owner 合并，不整盖。

直接验证入口：`node --test tests/harness-v1/native-maintenance-adoption.test.mjs`；仅本地 Mock 与 C 盘小 SQLite 临时库，不读取用户库，不构建发行包或请求模型。实际采用结果与检查交父做一次未参与写入者 Critique；本说明不代独立裁决。
