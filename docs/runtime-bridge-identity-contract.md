# runtime / bridge 身份观测与核对合同（`bridge-identity@1`）

日期：2026-11-04。本文件在本波改代码**之前**冻结。它是第七波唯一有界返修的局部合同，不重新裁决 v3 路线，也不替代 `protocol-v3@1`。

## 0. 前提与不声称

- 前提：`runtime` 是由宿主用正式 `loadPackage` + `openInstance` 得到的已打开实例句柄。本卡只在这个前提下核对身份。
- **不声称**能认证任意伪造的 `runtime` 对象或任意恶意宿主；不引入 loader 品牌/签名/全系统重设计。
- **不声称**这是浏览器隔离、origin/MessagePort 验证或热重载能力：正式 runtime 没有 reload API，使用期实验只能用测试宿主的窄代理，报告中必须如实标注。
- 不改 `loaded package` 的构图、`trust`、store schema、提交语义或公共协议；`CAPABILITIES.ui` 不变。

## 1. runtime 只读身份观测（增量）

`runtime.inspect()` 在既有字段之外新增一个**只读摘要字符串**：

```ts
inspect(): {
  instanceId: string;
  packageId: string;
  digest: string;                  // 既有：该 runtime 实际装载的包摘要
  executionProfileDigest: string;  // 新增：打开时捕获的装载画像摘要（loader 计算值）
  backend: string; stateMode: string;
  store: object; storeInfo?: object; toolRecords: object[]; tools: object; execution: object;
}
```

- 值来源：`openInstance` 收到的已装载 `package.executionProfileDigest`，在打开时捕获，**与任何 activation 传入的 package 无关**。
- 只返回摘要字符串；不暴露执行上下文、skill 源码、完整包或新权限。
- 纯增量：旧字段、store schema、提交回执、协议一律不变。

## 2. activation 双基准核对

`openActivation`（建通道之前）与每条既有 `assertUsable` 路径（`send`/`publicView`/`readCommitted`/`readResource`/`subscribe`）都要求，且**同一次判定只取一份 `inspect()` 结果**：

```
binding.packageDigest          === inspect.digest === package.digest
binding.executionProfileDigest === inspect.executionProfileDigest === package.executionProfileDigest
```

核对顺序（决定错误字段与 `expected` 的来源）：

1. `instanceId` → `binding_mismatch` / `instanceId`
2. runtime `digest` 有效性（读失败见 §3）
3. `binding.packageDigest !== runtime.digest` → `binding_mismatch` / `packageDigest`，`expected` = runtime 的 digest
4. `binding.packageDigest !== package.digest` → `binding_mismatch` / `packageDigest`，`expected` = 传入 package 的 digest
5. runtime `executionProfileDigest` 有效性
6. `binding.executionProfileDigest !== runtime.executionProfileDigest` → `binding_mismatch` / `executionProfileDigest`，`expected` = runtime 的画像摘要
7. `binding.executionProfileDigest !== package.executionProfileDigest` → `binding_mismatch` / `executionProfileDigest`，`expected` = 传入 package 的画像
8. `activationEpoch`、`baseVersion`（沿用现规则：open 时 `binding_mismatch`，使用期 `version_conflict`）

要点：**第 6 步之后，伪造"package 与 binding 同时错标画像"不再能打开**——因为 runtime 的画像来自实际装载，不来自 activation 参数。

## 3. 错误分类

| 场景 | code | `details.field` |
|---|---|---|
| runtime 缺 `digest`、`null`、空串、非字符串、非 `sha256:<64 lowercase hex>` | `runtime_invalid` | `packageDigest` |
| runtime 缺 `executionProfileDigest`、`null`、空串、非字符串、非摘要格式 | `runtime_invalid` | `executionProfileDigest` |
| 身份有效但 binding / package / runtime 三者不一致 | `binding_mismatch` | `packageDigest` 或 `executionProfileDigest` |
| `runtime.inspect()` 抛错或返回非对象 | `runtime_invalid` | 无（保留 cause） |

`runtime_invalid` 与 `binding_mismatch` 是**不同**的分类：前者表示宿主观测不完整，后者表示三方身份不一致。不允许把前者合并进后者来"看起来更严格"。

## 4. 失败语义

- open 阶段失败：不创建通道、不发布 channel 句柄、不运行 backend/program/tool、不提交；`bridge.channelCount()` 不变。
- 使用期失败：不改草稿、不改本地视图、不推进 `seenVersion`；已发生的世界提交不回滚；错误对象原样返回（`ContractError`，保留 `code`/`details`）。
- 正常路径不受影响：同包同画像的 draft/submit、幂等重放、异载荷冲突、版本/epoch、close、晚到提交语义全部保持。

## 5. 使用期重核的边界（A7-4）

- 正式 runtime **没有** reload 或换包 API。使用期实验只能用测试宿主的**窄代理**：`inspect()` 在首次合法事件之后返回不同画像，其余方法转发真实 runtime。
- 该实验证明"桥每次使用都重新核对"，**不证明**正式 loader 能产生同 digest 不同 profile，也不声称产品有热切换功能。
- 撤掉使用期重核的变异只允许在 TEMP 生成，同一断言必须变红。

## 6. 兼容与迁移

- 新字段是增量观测；旧调用方（`bindingFor` 等测试 helper、CLI、demo）不受影响。
- 旧 seal（`878a89d3…`）立即不再代表新候选：`runtime.mjs` 与 `host-bridge.mjs` 字节变化后必须重新封存，`coreDigest` 沿 `wrc-core-digest@1` 唯一标准，不新增排除项、不硬编码文件数。
- 新增字段不改变 `captureCore` 的枚举范围（仍是 `harness-v1/` 下全部 `.mjs/.json`）。

## 7. 验收映射

| 合同条款 | 验收 |
|---|---|
| §1 只读观测、与 activation 无关 | A7-1（正式 runtime inspect 画像 = loader A；A/B 画像确实不同） |
| §2 双基准、覆盖伪造 package 画像 | A7-1、A7-3；探针 `runtime-profile-pair` |
| §2 保留原 package 保护 | A7-2；探针 `runtime-package-pair`；变异 `runtime-package-unchecked` |
| §2 使用期重核 | A7-4；探针 `runtime-identity-use`；变异 `event-identity-unchecked` |
| §3 缺身份分类 | A7-5；探针 `runtime-invalid`；变异 `runtime-identity-invalid-unchecked` |
| §4 零副作用 | A7-6（先证正常有增长，再证拒绝全零） |
| §5 画像变异 | 变异 `runtime-profile-unchecked` |
| §6 重新封存 | A7-8（seal 自洽、逐项深等、除 runtime/host-bridge 外 21 项不变） |
