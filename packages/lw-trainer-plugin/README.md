# 风灵月影控制台

先开启，再修改作品声明的硬账字段。仅使用 Node.js 24 内置模块；设置、审计和一次性指令写入 `<dataRoot>/lw-trainer-plugin/trainer.sqlite`，未提供数据目录时使用内存 SQLite。

```js
import { createLwTrainerService } from './index.mjs';
const trainer = createLwTrainerService({ dataRoot });
trainer.saveSettings({ enabled: true });
const scope = { runtimeId: 'lw', workId: work.manifest.id, sessionId: 'game-1', branchId: 'main' };
const receipt = await trainer.applyLedgerPatch({
  scope, actorOrTarget: 'world', patch: { set: { gold: 100 }, delta: {} },
  reason: '调整旅行资金',
  applyToState: args => store.applyTrainerLedgerPatch({ ...args, branchId: scope.branchId }),
});
await trainer.undoAudit(receipt.auditId, {
  restoreState: args => store.restoreTrainerLedger({ ...args, branchId: scope.branchId }),
});
```

`patch` 只允许 `{ set?, delta? }`，二者为字段映射；delta 必须为有限数字，set 必须为 JSON 值。拒绝 NaN、Infinity、非 JSON 对象、原型污染键及额外操作键。作品字段、类型、上下限与目标权限由注入的合法 State owner 校验，回调返回 `{ ok: true, before, after }`；`{ ok: false, ... }` 原样返回且不记成功日志，抛出的原始错误保持不变。异步回调受服务级串行执行保护。回调必须原子写入，拒绝时不能先改部分状态。

回调与审计是两个持久化库，不能形成跨库 SQLite 原子事务；审计事务失败会显式抛出原始错误，State owner 应依据回调收据核对状态后恢复，不能自动重发。Store 自身的数值修改是原子提交，并在 State 标记辅助。

`undoAudit` 只撤销该 scope 最近一次尚未撤销的数值修改；`restoreState` 接收 `{ scope, actorOrTarget, before, after, auditId }`，须核对当前改过的字段仍等于 after，再恢复 before，避免覆盖后续游玩结果。回调返回 `{ ok: true, before, after }`，两份快照是本次回撤实际发生的前后状态，包含未被回撤的后续变化。撤销写入独立 `ledger_undo` 审计，原记录不删除，辅助历史不清零；即使关闭插件仍可撤销已有修改。

## 下一幕安排一次机会

```js
trainer.queueFateDirective({ scope, text: '下一幕让目标刚好带着钥匙出现', tone: '自然巧合' });
const trainerDirectives = trainer.consumeFateDirectives(scope);
const result = await engine.play({ inputText: '我走进大厅', trainerDirectives });
```

排队必须已开启；消费在 SQLite 事务中取出该 scope 的未消费指令并记 `fate_directive` 审计，第二次返回空数组。关闭时消费返回空数组，原队列保留到再次开启。消费即视为辅助过；生成失败也不自动重新排队。宿主应在准备发送下一轮时消费，只把本次返回值交给本次 `play`。

`readSessionAudit(scope)` 返回 `{ assisted, patchCount, directiveCount, recentLogs }`，patchCount 含已撤销修改，directiveCount 只统计已消费指令；排队未执行不算辅助。`recentLogs` 为最近 20 条（新到旧），数量统计覆盖整个会话历史。`readSettings()`、`saveSettings({ enabled })`、`close()` 管理服务生命周期。

scope 可以是非空会话字符串，或 `{ runtimeId, workId, sessionId, branchId? }`（branchId 缺省 main；可写 `scene: 'lw'`）；对象字段固定且按确定顺序序列化，其他运行域被拒绝。

参考/复用自：本仓库 `packages/context-insight-plugin/store.mjs` 与 `packages/cooperative-rp-runtime/work-package/ledger-and-ui.mjs`（沿用本工程许可）；自写理由：索引各方没有 Living-World 单次命运干涉与硬账审计组合的现成实现，复用本工程 SQLite 和硬账 owner，不引入外部状态机。
