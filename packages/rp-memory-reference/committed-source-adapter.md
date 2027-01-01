# committed-source-adapter：显式选定已提交正文的只读 source 投影

日期：2026-11-05。
状态：**只读 source 适配合同；不是角色接线、包语义决策、生产 ACL 或第二权威存储。**

## 1. 用途

`readCommittedSources(store, options)` 把调用方**显式选定**的正式提交 `turn.text` 投影成 E reader 可接受的 source 输入，并保留维护者来源定位。

它不是全量发现，不从正文/人物/摘要/日志推断关系，不生成观察/告知/信念，不把 `turn.text` 升格为世界事实。

## 2. 调用

```js
import { readCommittedSources } from './committed-source-adapter.mjs';

const { readerInput, provenance } = readCommittedSources(store, {
  instanceId: 'ledger',
  packageId: 'neutral',
  packageDigest: 'sha256:neutral',
  branchId: 'main',
  policyVersion: 'declared-policy',
  sourceMode: 'committed-turn-text',
  selections: [
    { sourceId: 'source:first', requestId: 'stored-1' },
    { sourceId: 'source:second', requestId: 'stored-2' }
  ]
});
```

- 调用方先打开 store，并负责关闭；本函数不调用 `openInstance/commit/close`。
- 只使用公开 `store.snapshot` 与 `store.findCompleted`。
- 同步执行；没有重试、定时器、后台任务、CLI 或数据库所有权。

## 3. options

| 字段 | 要求 |
|---|---|
| `instanceId` | 非空字符串；与 snapshot.instanceId 完全一致 |
| `packageId` | 非空字符串；与 snapshot.packageId 完全一致 |
| `packageDigest` | 非空字符串；与 snapshot.packageDigest 完全一致 |
| `branchId` | 非空字符串；**调用方声明**，store 不验证，不默认 `main` |
| `policyVersion` | 非空字符串；**调用方声明**，不用 packageDigest 偷偷补 |
| `sourceMode` | 精确 `'committed-turn-text'` |
| `selections` | 数组，可空；每项恰 `{sourceId, requestId}`，均非空字符串 |

- 未知字段、缺字段、非法形状、重复 sourceId、重复 requestId 拒绝。
- 空 selections 表示本次没有选择，不表示数据库为空。
- sourceId/requestId 由调用方给出；不从正文、turnId 模板、数组序号、人物名或日志猜。

## 4. 返回

```js
{
  readerInput: {
    instanceId, branchId, policyVersion,
    sources: [{ sourceId, revision: 'sha256:<utf8-text-hash>', text: '<exact turn.text>' }],
    relations: { observations: [], tellings: [], beliefs: [] }
  },
  provenance: {
    sourceMode, instanceId, packageId, packageDigest,
    declared: { branchId, policyVersion },
    beforeVersion, afterVersion, sourceCount,
    sources: [{
      sourceId, requestId, completedVersion,
      turnTextPath: 'findCompleted.turn.text',
      turnTextBytes, turnTextSha256
    }]
  }
}
```

- `sources` 顺序与 selections 一致；`revision` 是精确 UTF-8 正文 hash。
- 不加 `clock/keywords/entities`；不 trim/摘要/换行归一。
- provenance 只在维护者侧；不复制全文，不进入角色结果。
- 输出是 detached copy；调用方改它不影响 store。

## 5. 读序列与失败

1. `S1 = snapshot(instanceId)`；核 instanceId/packageId/packageDigest、版本。
2. 逐个 `findCompleted(instanceId, requestId)`。
3. 核 `requestId`、`hasTurn === true`、`turn` 对象、`turn.text` 非空字符串。
4. 核 `receipt.requestId/requestId` 与 `receipt.version/completed.version`。
5. `S2 = snapshot(instanceId)`；核同一身份、`S2.version === S1.version`。
6. 失败直接抛；不自动重试；不返回半份。

错误：

| code | 条件 |
|---|---|
| `committed_source_options_invalid` | options/selection 形状、缺字段、未知字段、空/重复 id、sourceMode 错误 |
| `committed_source_store_invalid` | store 缺少 snapshot/findCompleted |
| `committed_source_snapshot_invalid` | snapshot 非对象/版本非法 |
| `committed_source_identity_mismatch` | instanceId/packageId/packageDigest 不符 |
| `committed_source_request_missing` | findCompleted 返回 undefined |
| `committed_source_request_mismatch` | requestId/receipt/version 关联不符 |
| `committed_source_turn_missing` | hasTurn 非 true、turn 非对象、turn.text 非非空字符串 |
| `committed_source_snapshot_unstable` | S1/S2 版本变化 |

`store.snapshot`/`store.findCompleted` 自身抛出的错误原样透传，不包装成空源。

## 6. 与 reader 的真实边界

- `readerInput.relations` 固定空三数组：**source-only**，不生成角色材料；不是包缺关系时的一般业务回退规则。
- 交给 `createMemoryReader` 可构造；但 `bindObserver('yi')` 会抛 `memory_observer_unknown`（没有注册观察者）。不能把“构造成功”说成“可 search 零命中”。
- 已有观察者的无权限/不存在 source 读取是 `{available:false, reason:'not-available'}`；只有**可见源**坏 revision 才抛 `memory_reference_revision_mismatch`。构造期 relations 悬空才抛 `memory_reference_dangling`。
- 不修改 reader/observer-view，不补观察/告知/信念，不把 `turn.text` 当世界结算。
- 只覆盖选定 request；不是全量发现、事务快照、分支/回档。

## 7. 适用范围

- **可做**：已提交 `turn.text` 的精确 source 投影、维护者审计、后续人工/包声明关系的输入基础。
- **不可做**：推导谁看见/被告知/相信；从 worldRecords 自动抽正文；全库重建；旧分支回档；生产授权。
- `state.mode=none` 的会话原文仍可投影；空世界记录不是损坏，也不补造关系。
- `state.mode=records` 的其他 JSON 不拼进正文。

## 8. 未验证

本文件是函数合同；动态验证在 `tests/harness-v1/rp-memory-committed-source-adapter.test.mjs`。不声称长期记忆/角色效果/生产资格。
