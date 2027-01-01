# 三档难度与风灵月影控制台交付候选

包内实现与本地验证已完成：默认 `hardcore`、会话与全局持久难度、单轮覆盖、五岗位动态尺度，以及默认关闭的独立 SQLite 控制台。独立只读复审仍在途；负责人可按以下入口核验候选，复审结论到达后再作最终接纳。

## 使用入口

```js
import { createLivingWorldTeamEngine } from './index.mjs';
import { createLwTrainerService } from '../../lw-trainer-plugin/index.mjs';

const engine = createLivingWorldTeamEngine({ work, store, backend });
engine.setDifficultyMode('relaxed');
const difficulty = engine.getDifficultyMode();

const trainer = createLwTrainerService({ dataRoot });
trainer.saveSettings({ enabled: true });
const scope = { runtimeId: 'lw', workId: work.manifest.id, sessionId, branchId: 'main' };
const patch = await trainer.applyLedgerPatch({
  scope, actorOrTarget: 'world', patch: { delta: { parts: 2 } }, reason: '补充维修材料',
  applyToState: args => store.applyTrainerLedgerPatch({ ...args, branchId: scope.branchId }),
});
await trainer.undoAudit(patch.auditId, {
  restoreState: args => store.restoreTrainerLedger({ ...args, branchId: scope.branchId }),
});
trainer.queueFateDirective({ scope, text: '下一幕让目标刚好带着钥匙出现' });
const result = await engine.play({ inputText: '我查看大厅', trainerDirectives: trainer.consumeFateDirectives(scope) });
await result.chronicler;
```

完整契约见 [DIFFICULTY.md](DIFFICULTY.md) 与 [插件 README](../../lw-trainer-plugin/README.md)。当前 Store 的数值目标为 `world` 下作品已声明的硬账；其他目标的合法 State owner 由注入回调承担。控制台改账需在回合空闲时进行；旧前景若与改账并发，提交明确拒签 `REVISION_CONFLICT`。

## 证据与测试结果

最终日志：`tests/cooperative-rp-runtime/lw-difficulty-and-trainer-20261207-181415.log`。

使用 `node`（v24.20.0）运行以下文件，**23 通过、0 失败、0 跳过**：

| 测试文件（均位于 tests/cooperative-rp-runtime） | 结果 |
| --- | --- |
| `lw-difficulty-and-trainer.test.mjs` | 6/6 |
| `cache-and-rebirth-v1.test.mjs` | 4/4 |
| `team-engine-v1.test.mjs` | 4/4 |
| `lw-preset-and-at-learnings.test.mjs` | 4/4 |
| `lw-work-package-v1.test.mjs` | 5/5 |

- **请求结构 / Mock 模型**：`hardcore → relaxed → protagonist → hardcore`，主持、判官、演员、主笔、场记共 15 组相邻请求，`measureCachePrefixStability.staticRatio` 全部为 **1**；静态 System 相等，既往追加历史是原样前缀。
- **请求结构 / Mock 模型**：每档动态尺度为四行且只含当前档；硬核请求不含“主角光环”，主角档请求不含“严禁放宽/绝不放水”；静态难度路由仅有指定一句中性锚点。
- **真实 SQLite / 注入 State owner**：默认关闭拒绝写账；开启后合法改账、原账/新账审计、最近修改撤销、未变字段保留后续变化、已变字段拒绝覆盖、并发异步修改按序审计均通过。关闭再重建服务后设置与修改/撤销审计保留。
- **真实 SQLite / Mock 模型**：指令排队冷重启后仍在，只消费一次，第二次和再次重启均返回空；只进入主持/判官本轮动态尾，演员不接收后台指令，主笔接收判定后的事实；后轮不重发。State、回合记录、审计均诚实标记辅助，撤销与轮回不清零辅助历史。
- **既有核心回归**：第 7 → 8 轮静态比率均为 1；整包前缀重合为主笔 **0.8624**、判官 **0.9007**、演员 **0.8736**、主持 **0.9558**。

## 实际修复与文件

旧岗位规则与 `gmTone` 存在静态尺度措辞，已移到动态区；《水世界》原件中的“主角光环”在请求中等义投影为“身份特权”，交易条件与原件保持。

另外发现并修复两处硬账缺陷：有限数字相加可以溢出为 `Infinity`，旧执行器仍返回成功；场记推进版本后改账，错误的 `fg_revision + 1` 会让旧前景把控制台修改误当后台更新。新增断言分别验证非有限结算拒绝、旧前景拒签。

新增：

- `packages/lw-trainer-plugin/{index.mjs,service.mjs,README.md,NOTICE.md}`
- `packages/cooperative-rp-runtime/team-engine/{DIFFICULTY.md,DIFFICULTY-TRAINER-DELIVERY.md}`
- `tests/cooperative-rp-runtime/lw-difficulty-and-trainer.test.mjs`

修改：

- `packages/cooperative-rp-runtime/team-engine/{engine.mjs,store.mjs,presets.mjs,skills.mjs,index.mjs}`
- `packages/cooperative-rp-runtime/work-package/ledger-and-ui.mjs`
- `tests/cooperative-rp-runtime/lw-preset-and-at-learnings.test.mjs`：将旧 `gmTone` 静态断言改为动态断言，并检查主角档不带旧硬核探索规则。

## 接纳条件与剩余依赖

独立复审仍在途，由负责人接收结论并处理真实 blocker；本地 Mock 证明请求结构与状态链路，真实模型对三档的实际叙事服从程度尚未验证。桌面/移动端宿主、UI 与成就系统接线由负责人后续统一实施。

State 回调与插件审计分属两个 SQLite 库，没有跨库原子事务；审计写入失败会保留原始错误，宿主应依据 State 收据核对并恢复，不能自动重发。此约束见插件 README。

参考/复用自：本工程 `packages/context-insight-plugin/store.mjs`、`packages/cooperative-rp-runtime/{cache-prefix.mjs,work-package/ledger-and-ui.mjs}`（许可 AGPL-3.0）；自写理由：现有参考索引没有 Living-World 三档动态尺度与数值审计、最近修改撤销、单次命运干涉的完整组合，沿本工程缓存与硬账 owner 实现。
